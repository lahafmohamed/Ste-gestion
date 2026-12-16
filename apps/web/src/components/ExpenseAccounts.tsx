import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  EXPENSE_KEYS,
  PAYMENT_METHOD_LABELS,
  type AccountEventDTO,
  type ExpenseRowDTO,
} from "@ste/shared";
import Button from "./ui/Button";
import DateField from "./ui/DateField";
import { FormError } from "./ui/Feedback";
import Input, { Field } from "./ui/Input";
import SelectField from "./ui/SelectField";
import { expensesApi, vouchersApi } from "../lib/api";
import { fmtFcfa, fmtInt, normalizeDecimal, todayISO } from "../lib/format";

// Comptes des postes calculés (SODEFOR, Ibrahim, Transport…) : sortis de la
// page Dépenses le 2026-11-30 pour la page Comptes. Ici : regroupement, calcul
// du relevé, lecture des soldes et formulaires (report, bonus). L'écran d'un
// compte (liste, contrats, relevé) est dans AccountSheet.

export function fmtDate(iso: string): string {
  return new Date(iso).toLocaleDateString("fr-FR");
}

/** Montant tapé → nombre (virgule acceptée) ; NaN si vide. */
export function parseAmount(v: string): number {
  return v.trim() === "" ? NaN : Number(v.replace(",", "."));
}

// Un compte par tiers (SODEFOR, Ibrahim, Transport…), suivi sur tous les
// contrats : dû cumulé, payé cumulé, solde. Solde positif = on lui doit ;
// négatif = avance versée (payé au-delà du dû). Une avance se résorbe quand le
// dû monte, se reporte sur un autre contrat, ou se solde par un bonus — somme
// que le patron accorde en plus du prix, ajoutée au dû du poste.
//
// Un compte peut porter plusieurs postes : Ibrahim fait le cubage ET le
// sous-cubage (dit le 2026-12-03) — un seul compte, solde net, mais chaque
// poste garde ses lignes, ses paiements et son total. Le poste IBRAHIM est le
// cubage (m³ Ø × prix), le poste CUBAGE le sous-cubage (camions × prix).

export type ExpenseKey = NonNullable<ExpenseRowDTO["key"]>;

/** Compte d'un poste, quand il n'est pas le sien propre. */
const ACCOUNT_OF: Partial<Record<ExpenseKey, ExpenseKey>> = { CUBAGE: "IBRAHIM" };
const ACCOUNT_LABELS: Partial<Record<ExpenseKey, string>> = { IBRAHIM: "Ibrahim" };
/** Nom du poste à l'intérieur d'un compte à plusieurs postes. */
const PART_LABELS: Partial<Record<ExpenseKey, string>> = {
  IBRAHIM: "Cubage",
  CUBAGE: "Sous-cubage",
};

export function accountOf(key: ExpenseKey): ExpenseKey {
  return ACCOUNT_OF[key] ?? key;
}

/** Libellé du poste dans son compte (« Cubage », « Sous-cubage ») ; null si poste unique. */
export function partOf(key: ExpenseKey | null): string | null {
  return key ? (PART_LABELS[key] ?? null) : null;
}

/** Compte et poste en clair : « Ibrahim · Sous-cubage », sinon le libellé de la ligne. */
export function postLabel(key: ExpenseKey | null, fallback: string): string {
  const part = partOf(key);
  return key && part ? `${ACCOUNT_LABELS[accountOf(key)] ?? fallback} · ${part}` : fallback;
}

export type AccountPart = {
  key: ExpenseKey;
  label: string;
  amount: number;
  paid: number;
  balance: number;
};

export type Account = {
  /** Poste principal du compte (IBRAHIM pour cubage + sous-cubage). */
  key: ExpenseKey;
  label: string;
  /** Lignes contrat × poste, dans l'ordre de l'API : les postes d'un contrat se suivent. */
  rows: ExpenseRowDTO[];
  /** Un par poste ; plus d'un = colonne Poste et sous-totaux. */
  parts: AccountPart[];
  /** Contrats distincts (une ligne par poste). */
  contracts: number;
  amount: number;
  paid: number;
  balance: number;
};

function sums(rows: ExpenseRowDTO[]) {
  const amount = rows.reduce((s, r) => s + Number(r.amount), 0);
  const paid = rows.reduce((s, r) => s + Number(r.paidAmount ?? 0), 0);
  return { amount, paid, balance: Math.abs(amount - paid) < 1 ? 0 : amount - paid };
}

export function buildAccounts(rows: ExpenseRowDTO[]): Account[] {
  const byAccount = new Map<ExpenseKey, ExpenseRowDTO[]>();
  for (const r of rows) {
    if (r.kind !== "computed" || !r.key) continue;
    const id = accountOf(r.key);
    const g = byAccount.get(id);
    if (g) g.push(r);
    else byAccount.set(id, [r]);
  }
  return EXPENSE_KEYS.flatMap((key) => {
    const g = byAccount.get(key);
    if (!g) return [];
    const parts = EXPENSE_KEYS.flatMap((k) => {
      const pr = g.filter((r) => r.key === k);
      if (pr.length === 0) return [];
      return [{ key: k, label: PART_LABELS[k] ?? pr[0].label, ...sums(pr) }];
    });
    return [
      {
        key,
        label: ACCOUNT_LABELS[key] ?? g[0].label,
        rows: g,
        parts,
        contracts: new Set(g.map((r) => r.contractId)).size,
        ...sums(g),
      },
    ];
  });
}

/** Écart d'arrondi (centimes du m³ × prix) : ne fait pas un solde. */
export function clean(n: number): number {
  return Math.abs(n) < 1 ? 0 : n;
}

// ── Solde : une seule lecture sur toute la page Comptes ─────────────────
// Encre = on lui doit (le cas courant, donc sans couleur) ; vert + le mot
// « avance » = payé au-delà du dû ; gris = à jour, ou un reste de moins de
// RESIDUE FCFA. L'ambre ne sert qu'au grand solde d'un compte : posé sur
// chaque ligne (avant le 2026-12-16), 307 FCFA criait autant que 10 millions.

/**
 * Seuil d'affichage, comme la carte « Compte IBE » du tableau de bord : un
 * reste plus petit s'écrit en gris. Il reste dû et compte dans les totaux.
 */
const RESIDUE = 1000;

/** Ligne soldée, ou à quelques centaines de francs près : elle s'efface. */
export function isQuiet(v: number): boolean {
  return Math.abs(clean(v)) < RESIDUE;
}

/**
 * Montant d'une colonne de soldes, en FCFA sans unité. « avance » se place
 * avant le chiffre : les unités restent alignées à droite. `stack` : au-dessus,
 * pour les colonnes étroites du tableau contrat × compte.
 */
export function SoldeCell({ v, stack = false }: { v: number | null; stack?: boolean }) {
  if (v === null) return <span className="font-normal text-brand-500">—</span>;
  const n = clean(v);
  if (n === 0) return <span className="font-normal text-brand-500">à jour</span>;
  if (n < 0)
    return (
      <span className="whitespace-nowrap font-medium text-parc-800">
        <span className={`font-normal ${stack ? "block text-xs" : "mr-1.5 text-sm"}`}>avance</span>
        {fmtInt(-n)}
      </span>
    );
  return (
    <span
      className={`whitespace-nowrap ${
        isQuiet(n) ? "font-normal text-brand-500" : "font-medium text-brand-900"
      }`}
    >
      {fmtInt(n)}
    </span>
  );
}

// ── Relevé ──────────────────────────────────────────────────────────────
// Le dû d'un poste n'a pas de date (m³ × prix recalculé à la volée) : un
// relevé part du dû calculé à ce jour hors bonus, ajoute les bonus (datés),
// retire les règlements, et finit exactement sur le solde. Un seul calcul pour
// l'onglet Historique (un compte) et le relevé d'un contrat (AccountSheet).

/** Bons et bonus repris du classeur Numbers : la note porte cette marque. */
export const HISTO_MARK = /^\[Historique Numbers[^\]]*\]\s*/;

/** Effet sur le solde : un bonus l'augmente, un règlement le baisse. */
export function effect(e: AccountEventDTO): number {
  return e.kind === "bonus" ? Number(e.amount) : -Number(e.amount);
}

/**
 * Relevé de lignes d'un même compte : `opening` = dû calculé hors bonus,
 * `after` = solde après chaque mouvement (événements du plus ancien au plus
 * récent), `closing` = solde final, égal à montant − payé.
 */
export function statement(rows: ExpenseRowDTO[], events: AccountEventDTO[]) {
  const amount = rows.reduce((s, r) => s + Number(r.amount), 0);
  const paid = rows.reduce((s, r) => s + Number(r.paidAmount ?? 0), 0);
  const bonus = rows.reduce(
    (s, r) => s + r.bonuses.reduce((t, b) => t + Number(b.amount), 0),
    0
  );
  const opening = amount - bonus;
  const after = new Map<string, number>();
  let run = opening;
  for (const e of events) {
    run += effect(e);
    after.set(e.id, run);
  }
  return { amount, paid, bonus, opening, after, closing: run };
}

/**
 * Un mouvement en clair : ce que c'est, et la note utile. Les bons repris du
 * classeur portent tous « Compte X · … · mode de règlement non précisé au
 * classeur » : on garde la citation, l'origine se dit une fois par relevé.
 */
export function eventText(e: AccountEventDTO): {
  title: string;
  /** Mode de règlement (« Chèque n° 123 ») ; null pour un bonus ou un report. */
  method: string | null;
  note: string | null;
} {
  const fromWorkbook = !!e.note && HISTO_MARK.test(e.note);
  let note = e.note?.replace(HISTO_MARK, "").trim() || null;
  if (fromWorkbook && note) {
    note =
      note
        .replace(/^Compte [^·]+ · /, "")
        .replace("mode de règlement non précisé au classeur", "mode non précisé") || null;
    // Réduite à « mode non précisé », la note commence la ligne.
    if (note) note = note[0].toUpperCase() + note.slice(1);
  }
  if (e.kind === "bonus") return { title: "Bonus accordé", method: null, note };
  if (e.kind === "transfer") {
    const other = e.counterpart?.contractCode ?? "un autre contrat";
    const way = Number(e.amount) < 0 ? `Avance reportée vers ${other}` : `Avance reçue de ${other}`;
    return { title: [way, e.voucherNumber].filter(Boolean).join(" · "), method: null, note };
  }
  // Repris du classeur : la « référence » est le texte cité dans la note.
  const ref = e.reference && !fromWorkbook ? ` n° ${e.reference}` : "";
  return {
    title: `Paiement ${e.voucherNumber ?? ""}`.trim(),
    method: e.method ? PAYMENT_METHOD_LABELS[e.method] + ref : null,
    note,
  };
}

/** « 6 mouvements repris du classeur Numbers », ou null si aucun. */
export function workbookText(events: AccountEventDTO[]): string | null {
  const n = events.filter((e) => e.note && HISTO_MARK.test(e.note)).length;
  if (n === 0) return null;
  return `${n} mouvement${n > 1 ? "s" : ""} repris du classeur Numbers`;
}

// ── Report d'une avance ─────────────────────────────────────────────────
// Le compte a une avance sur un contrat (payé au-delà) et « on lui doit » sur
// un autre : on reporte l'avance plutôt que de se faire rembourser. Même
// poste des deux côtés ; le bon créé (mode Report) trace l'opération.

/** Formulaire posé dans le relevé (fond déjà teinté) : filet au lieu d'un encadré. */
const FORM_BOX = "mt-3 rounded-lg bg-brand-50 p-3 ring-1 ring-inset ring-brand-100";
const FORM_INSET = "border-t border-brand-200 py-3";

export function TransferForm({
  label,
  from,
  targets,
  onDone,
  onCancel,
  inset = false,
}: {
  label: string;
  inset?: boolean;
  /** Ligne source : son `due` est négatif (crédit). */
  from: ExpenseRowDTO;
  /** Lignes du même compte où il reste à payer. */
  targets: ExpenseRowDTO[];
  onDone: (number: string) => void;
  onCancel: () => void;
}) {
  const qc = useQueryClient();
  const credit = -Number(from.due);
  const [toContractId, setToContractId] = useState(targets[0]?.contractId ?? "");
  const target = targets.find((t) => t.contractId === toContractId);
  const [amount, setAmount] = useState(() =>
    String(Math.min(credit, Number(targets[0]?.due ?? credit)))
  );
  const [date, setDate] = useState(todayISO());
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);

  const transfer = useMutation({
    mutationFn: vouchersApi.transfer,
    onSuccess: (v) => {
      qc.invalidateQueries({ queryKey: ["expenses"] });
      qc.invalidateQueries({ queryKey: ["vouchers"] });
      onDone(v.number);
    },
    onError: (e: Error) => setError(e.message),
  });

  function pickTarget(id: string) {
    setToContractId(id);
    const t = targets.find((x) => x.contractId === id);
    if (t) setAmount(String(Math.min(credit, Number(t.due))));
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const n = parseAmount(amount);
    if (!(n > 0)) return setError("Montant requis");
    if (n > credit + 0.5)
      return setError(`${from.contractCode} n'a que ${fmtFcfa(credit)} d'avance`);
    if (!toContractId) return setError("Choisir le contrat cible");
    transfer.mutate({
      key: from.key!,
      fromContractId: from.contractId,
      toContractId,
      amount: String(n),
      transferredAt: new Date(`${date}T12:00:00`),
      note: note.trim() || undefined,
    });
  }

  return (
    <form onSubmit={submit} className={inset ? FORM_INSET : FORM_BOX}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="text-sm font-medium text-brand-900">
          Reporter l'avance de {from.contractCode} — {label}
        </span>
        <span className="text-sm tabular-nums text-brand-600">
          avance {fmtFcfa(credit)}
        </span>
      </div>
      {targets.length === 0 ? (
        <p className="mt-2 text-sm text-brand-600">
          Aucun autre contrat où ce compte reste à payer.
        </p>
      ) : (
        <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Field label="Vers le contrat" className="col-span-2">
            <SelectField
              value={toContractId}
              onChange={pickTarget}
              options={targets.map((t) => ({
                value: t.contractId,
                label: t.contractCode,
                hint: `on lui doit ${fmtFcfa(t.due)}`,
              }))}
              aria-label="Contrat cible"
            />
          </Field>
          <Field label="Montant reporté" className="col-span-2 sm:col-span-1">
            <Input
              inputMode="decimal"
              value={amount}
              onChange={(e) => setAmount(normalizeDecimal(e.target.value))}
              className="text-right tabular-nums"
            />
          </Field>
          <Field label="Date" className="col-span-2 sm:col-span-1">
            <DateField value={date} onChange={setDate} max={todayISO()} />
          </Field>
          <Field label="Note" className="col-span-2 sm:col-span-3">
            <Input
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Facultatif"
              maxLength={300}
            />
          </Field>
          <div className="col-span-2 flex items-end justify-end gap-2 sm:col-span-1">
            <Button onClick={onCancel}>Annuler</Button>
            <Button type="submit" variant="primary" disabled={transfer.isPending}>
              {transfer.isPending ? "Report…" : "Reporter"}
            </Button>
          </div>
          {target && parseAmount(amount) > 0 && (
            <p className="col-span-2 text-xs tabular-nums text-brand-600 sm:col-span-4">
              Après report : {from.contractCode} gardera{" "}
              {fmtFcfa(Math.max(0, credit - parseAmount(amount)))} d'avance, on devra{" "}
              {fmtFcfa(Math.max(0, Number(target.due) - parseAmount(amount)))} sur{" "}
              {target.contractCode}.
            </p>
          )}
        </div>
      )}
      {error && (
        <div className="mt-2">
          <FormError>{error}</FormError>
        </div>
      )}
    </form>
  );
}

// ── Bonus sur un compte ─────────────────────────────────────────────────
// Le prix au m³ ne change pas : le patron accorde une somme en plus, sur un
// contrat. Elle s'ajoute au dû du poste. Ouvert sur une ligne en avance, le
// formulaire propose l'avance comme montant : « ce qu'on a payé en plus était
// un bonus ».

export function BonusForm({
  label,
  row,
  onCancel,
  inset = false,
}: {
  label: string;
  inset?: boolean;
  row: ExpenseRowDTO;
  onCancel: () => void;
}) {
  const qc = useQueryClient();
  const advance = Math.max(0, -Number(row.due));
  // Un bonus se donne en francs entiers ; le dû calculé (m³ × prix) a des centimes.
  const [amount, setAmount] = useState(advance > 0 ? String(Math.round(advance)) : "");
  const [date, setDate] = useState(todayISO());
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);

  const refresh = () => qc.invalidateQueries({ queryKey: ["expenses"] });
  const add = useMutation({
    mutationFn: expensesApi.addBonus,
    onSuccess: () => {
      refresh();
      setAmount("");
      setNote("");
    },
    onError: (e: Error) => setError(e.message),
  });
  const remove = useMutation({
    mutationFn: expensesApi.removeBonus,
    onSuccess: refresh,
    onError: (e: Error) => setError(e.message),
  });

  const typed = parseAmount(amount);
  // Solde après ce bonus : positif = reste à payer, négatif = avance restante.
  const after = Number.isNaN(typed) ? null : Number(row.due) + typed;

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!(typed > 0)) return setError("Montant du bonus requis");
    add.mutate({
      contractId: row.contractId,
      key: row.key!,
      amount: String(typed),
      grantedAt: new Date(`${date}T12:00:00`),
      note: note.trim() || undefined,
    });
  }

  return (
    <form onSubmit={submit} className={inset ? FORM_INSET : FORM_BOX}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="text-sm font-medium text-brand-900">
          Bonus — {label} · {row.contractCode}
        </span>
        <span className="text-sm tabular-nums text-brand-600">
          {advance > 0
            ? `avance en cours ${fmtFcfa(advance)}`
            : `dû ${fmtFcfa(row.amount)} · payé ${fmtFcfa(row.paidAmount ?? 0)}`}
        </span>
      </div>

      {row.bonuses.length > 0 && (
        <ul className="mt-2 divide-y divide-brand-100 rounded-lg bg-white ring-1 ring-brand-100">
          {row.bonuses.map((b) => (
            <li key={b.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-1.5">
              <span className="min-w-0 flex-1 text-sm text-brand-700">
                <span className="tabular-nums">{fmtDate(b.grantedAt)}</span>
                {b.note && <span className="text-brand-500"> · {b.note}</span>}
              </span>
              <span className="font-medium tabular-nums text-brand-900">{fmtFcfa(b.amount)}</span>
              <Button
                size="xs"
                variant="ghost-danger"
                disabled={remove.isPending}
                onClick={() => remove.mutate(b.id)}
              >
                Retirer
              </Button>
            </li>
          ))}
        </ul>
      )}

      <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Field label="Montant du bonus" className="col-span-2 sm:col-span-1">
          <Input
            inputMode="decimal"
            value={amount}
            onChange={(e) => setAmount(normalizeDecimal(e.target.value))}
            placeholder="FCFA"
            className="text-right tabular-nums"
          />
        </Field>
        <Field label="Accordé le" className="col-span-2 sm:col-span-1">
          <DateField value={date} onChange={setDate} max={todayISO()} />
        </Field>
        <Field label="Note" className="col-span-2">
          <Input
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Facultatif — pourquoi ce bonus"
            maxLength={300}
          />
        </Field>
        <p className="col-span-2 self-center text-xs tabular-nums text-brand-600 sm:col-span-2">
          {after === null
            ? "Le bonus s'ajoute au dû de ce compte sur ce contrat ; le prix ne change pas."
            : after > 0.5
              ? `Après ce bonus : reste ${fmtFcfa(after)} à payer.`
              : after < -0.5
                ? `Après ce bonus : avance restante ${fmtFcfa(-after)}.`
                : "Après ce bonus : compte à jour sur ce contrat."}
        </p>
        <div className="col-span-2 flex items-end justify-end gap-2">
          <Button onClick={onCancel}>Fermer</Button>
          <Button type="submit" variant="primary" disabled={add.isPending}>
            {add.isPending ? "Enregistrement…" : "Ajouter le bonus"}
          </Button>
        </div>
      </div>
      {error && (
        <div className="mt-2">
          <FormError>{error}</FormError>
        </div>
      )}
    </form>
  );
}
