"""Extrait les classeurs Numbers des contrats 2026 vers un JSON neutre.

Les classeurs du client tiennent un résumé PAR CAMION (pas de détail bille à
bille ni pièce à pièce) : B/L, nb de billes, cubages brousse / diamètre /
circonférence, débité par taille. Ce script ne fait que lire et normaliser ;
c'est `import-historique-numbers.mts` qui décide quoi écrire en base.

    python -I extract-numbers-historique.py <dossier des .numbers> <sortie.json>

Dépendance : numbers-parser (pip). Un classeur zippé (« X.numbers.zip ») doit
être dézippé avant : le dossier « X.numbers » obtenu se lit tel quel.
"""
import datetime
import json
import os
import re
import sys

from numbers_parser import Document

SIZE_COLS = ['7"+', "6x4", "6x3", "5x4", "5x3", "4x3", '2"', '1.5"', '1"']


def norm(v):
    """Libellé d'en-tête comparable : guillemets droits, espaces écrasés, majuscules."""
    if v is None:
        return ""
    s = str(v).replace("”", '"').replace("“", '"').replace("″", '"')
    return re.sub(r"\s+", " ", s).strip().upper()


def num(v):
    if v is None or isinstance(v, bool) or isinstance(v, str):
        return None
    if isinstance(v, (int, float)):
        return round(float(v), 6)
    return None


def date(v):
    return v.strftime("%Y-%m-%d") if isinstance(v, datetime.datetime) else None


def table_rows(t):
    return [list(r) for r in t.rows(values_only=True)]


def col_index(header, *names):
    wanted = [norm(n) for n in names]
    for i, h in enumerate(header):
        if h in wanted:
            return i
    return None


def parse_trucks(rows):
    header = [norm(c) for c in rows[0]]
    c_bdr = col_index(header, "CBM BDR")
    c_dia = col_index(header, "CBM DIA")
    c_circ = col_index(header, "CIRC")
    c_deb = col_index(header, "DEBITE TOTAL")
    c_main = col_index(header, "MAIN SIZE")
    c_15 = col_index(header, '1.5"')
    c_one = col_index(header, '1"')
    c_long = col_index(header, "LONG")
    c_short = col_index(header, "SHORT")
    # Colonnes placées entre le rang (col 0) et CBM BDR : B/L puis billes (A, B, C).
    c_bl = 1
    bille_cols = list(range(2, c_bdr))
    trucks = []
    for r in rows[1:]:
        rank, bl = num(r[0]), num(r[c_bl])
        if rank is None or bl is None:
            continue  # sous-en-tête A/B/C, lignes vides du modèle, totaux
        billes = [int(n) for n in (num(r[c]) for c in bille_cols) if n]
        trucks.append(
            {
                "rank": int(rank),
                "bl": str(int(bl)),
                "billes": billes,
                "bdrM3": num(r[c_bdr]),
                "diaM3": num(r[c_dia]),
                "girthM3": num(r[c_circ]),
                "debiteM3": num(r[c_deb]),
                "mainM3": num(r[c_main]),
                "band15M3": num(r[c_15]),
                "oneInchM3": num(r[c_one]),
                "longM3": num(r[c_long]),
                "shortM3": num(r[c_short]),
            }
        )
    return trucks


def parse_sciage(rows):
    header = [norm(c) for c in rows[0]]
    cols = {s: col_index(header, s) for s in SIZE_COLS}
    c_total = col_index(header, "DEBITE TOTAL")
    out = {}
    for r in rows[1:]:
        rank, total = num(r[0]), num(r[c_total])
        if rank is None or not total:
            continue
        bl = num(r[1])
        out[int(rank)] = {
            "bl": str(int(bl)) if bl else None,
            "totalM3": total,
            "sizes": {s: (num(r[c]) or 0) for s, c in cols.items()},
        }
    return out


def parse_keyed_row(rows, row=1):
    """Tableau « une ligne d'en-têtes, une ligne de valeurs » → dict."""
    if len(rows) <= row:
        return {}
    return {norm(h): num(v) for h, v in zip(rows[0], rows[row]) if norm(h) and num(v) is not None}


def parse_account(rows):
    """Compte Ibrahim : lignes dû (colonne Total) et payé (colonne Payé), dans l'ordre."""
    entries = []
    for r in rows[1:-1]:
        d = date(r[0])
        label = r[4] if len(r) > 4 and isinstance(r[4], str) else None
        if isinstance(r[0], str) and r[0].strip():
            label = (r[0].strip() + (" — " + label if label else ""))
        cubage, total, paid = num(r[1]), num(r[2]), num(r[3])
        if total is None and paid is None:
            continue
        entries.append({"date": d, "cubageM3": cubage, "dueCfa": total, "paidCfa": paid, "label": label})
    last = rows[-1]
    return {
        "entries": entries,
        "totals": {"cubageM3": num(last[1]), "dueCfa": num(last[2]), "paidCfa": num(last[3])},
    }


def parse_file(path):
    doc = Document(path)
    name = re.sub(r"\.numbers$", "", os.path.basename(path).strip()).strip()
    out = {"file": name, "sheets": []}
    for sh in doc.sheets:
        sheet = {"name": sh.name.strip(), "tables": []}
        for t in sh.tables:
            rows = table_rows(t)
            if not rows:
                continue
            header = [norm(c) for c in rows[0]]
            entry = {"name": t.name.strip()}
            if "CBM BDR" in header:
                entry["kind"] = "trucks"
                entry["trucks"] = parse_trucks(rows)
            elif "DEBITE TOTAL" in header and '7"+' in header:
                entry["kind"] = "sciage"
                entry["byRank"] = parse_sciage(rows)
            elif "SODEFOR PRICE" in header:
                entry["kind"] = "prices"
                entry["values"] = parse_keyed_row(rows)
            elif "WOOD BUDGET" in header:
                entry["kind"] = "budgets"
                entry["values"] = parse_keyed_row(rows)
            elif "TOTAL TRUCKS" in header:
                entry["kind"] = "overview"
                entry["rows"] = [
                    {"label": r[0] if isinstance(r[0], str) else None,
                     **{norm(h): num(v) for h, v in zip(rows[0][1:], r[1:]) if norm(h)}}
                    for r in rows[1:]
                ]
            elif sh.name.strip().upper().startswith("COMPTE IBE"):
                entry["kind"] = "ibrahimAccount"
                entry.update(parse_account(rows))
            elif norm(t.name) == "FULL COST ANALYSIS":
                entry["kind"] = "costAnalysis"
                entry["lines"] = [
                    {"label": (r[0] or "").strip() if isinstance(r[0], str) else "TOTAL", "cfa": num(r[1])}
                    for r in rows[1:]
                    if num(r[1]) is not None
                ]
            elif header[:3] == ["DATE", "SODEFOR", "SODEFOR +"]:
                entry["kind"] = "sodeforPayments"
                entry["entries"] = [
                    {"date": date(r[0]), "sodefor": num(r[1]), "sodeforPlus": num(r[2]),
                     "reforestation": num(r[3]), "other": num(r[4]),
                     "label": r[5] if isinstance(r[5], str) else None}
                    for r in rows[1:-1]
                    if any(num(c) is not None for c in r[1:5])
                ]
            else:
                continue
            sheet["tables"].append(entry)
        if sheet["tables"]:
            out["sheets"].append(sheet)
    return out


def main():
    src, dest = sys.argv[1], sys.argv[2]
    paths = sorted(
        os.path.join(src, f) for f in os.listdir(src) if f.strip().lower().endswith(".numbers")
    )
    files = [parse_file(p) for p in paths]
    with open(dest, "w", encoding="utf-8") as f:
        json.dump({"extractedAt": datetime.date.today().isoformat(), "files": files}, f, ensure_ascii=False, indent=1)
    for fl in files:
        n = sum(len(t.get("trucks", [])) for s in fl["sheets"] for t in s["tables"])
        print(f"{fl['file']}: {len(fl['sheets'])} feuilles, {n} camions")


main()
