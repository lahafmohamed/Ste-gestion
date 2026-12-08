import ExcelJS from "exceljs";
import { fjSum, fjThicknessLabel, type FingerJointMonthDTO, type FjBy } from "@ste/shared";

// ── Classeur « Finger joint production », mise en page du client ──────
// RECAP FINGER-JOINT : stock départ, production, sorties, stock restant par
// épaisseur. Feuille du mois : une ligne par jour — production, vente, stock,
// puis le ponçage (poncés du jour, stock poncé, reste à poncer). Le classeur
// du client compensait chaque vente par un « poncé » négatif ; ici la vente
// sort du stock poncé, les colonnes de ponçage n'ont plus de nombre négatif.

/** « 2026-11 » → « NOVEMBRE 2026 ». */
export function fjMonthTitle(month: string): string {
  const d = new Date(`${month}-01T12:00:00Z`);
  return d.toLocaleDateString("fr-FR", { month: "long", year: "numeric", timeZone: "UTC" }).toUpperCase();
}

function header(row: ExcelJS.Row) {
  row.font = { bold: true };
  row.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
}

const thin: Partial<ExcelJS.Borders> = {
  top: { style: "thin" },
  left: { style: "thin" },
  bottom: { style: "thin" },
  right: { style: "thin" },
};

function box(ws: ExcelJS.Worksheet, fromRow: number, toRow: number, fromCol: number, toCol: number) {
  for (let r = fromRow; r <= toRow; r++) {
    for (let c = fromCol; c <= toCol; c++) ws.getRow(r).getCell(c).border = thin;
  }
}

export function fingerJointWorkbook(m: FingerJointMonthDTO): ExcelJS.Workbook {
  const wb = new ExcelJS.Workbook();
  const title = fjMonthTitle(m.month);
  const ths = m.thicknesses;
  const labels = ths.map((t) => fjThicknessLabel(t).replace(",", ".").replace(" ", ""));
  const v = (by: FjBy, t: number) => by[String(t)] ?? 0;

  // ── Récap ──
  const rec = wb.addWorksheet("RECAP FINGER-JOINT");
  const lastCol = 2 + ths.length + 1; // B + épaisseurs + total
  rec.mergeCells(2, 2, 2, lastCol);
  rec.getCell(2, 2).value = `RESUME PRODUCTION ${title}`;
  rec.getCell(2, 2).font = { bold: true, size: 14 };
  rec.getCell(2, 2).alignment = { horizontal: "center" };
  const rh = rec.getRow(4);
  labels.forEach((l, i) => (rh.getCell(3 + i).value = l));
  rh.getCell(lastCol).value = "TOTAL PANNEAUX";
  header(rh);

  // Stock restant en formule (départ + production − sorties ± écart), avec
  // son résultat : juste même sans recalcul.
  const letter = (i: number) => rec.getColumn(3 + i).letter;
  const rows: { label: string; by: FjBy; formula?: (c: string) => string; bold?: boolean }[] = [
    { label: "STOCK DEPART", by: m.opening.total },
    { label: "PRODUCTION MENSUEL", by: m.totals.produced },
    { label: "SORTIE DU MOIS", by: m.totals.out },
    ...(m.adjustment ? [{ label: "ECART INVENTAIRE", by: m.adjustment }] : []),
    {
      label: "STOCK RESTANT",
      by: m.closing.total,
      formula: (c: string) => `(${c}5+${c}6)-${c}7${m.adjustment ? `+${c}8` : ""}`,
      bold: true,
    },
    { label: "DONT PONCES", by: m.closing.sanded },
    { label: "RESTE A PONCER", by: m.closing.toSand },
  ];
  let r = 5;
  for (const x of rows) {
    const row = rec.getRow(r);
    row.getCell(2).value = x.label;
    ths.forEach((t, i) => {
      const c = letter(i);
      row.getCell(3 + i).value = x.formula ? { formula: x.formula(c), result: v(x.by, t) } : v(x.by, t);
    });
    row.getCell(lastCol).value = {
      formula: `SUM(${letter(0)}${r}:${letter(ths.length - 1)}${r})`,
      result: fjSum(x.by),
    };
    if (x.bold) row.font = { bold: true };
    r++;
  }
  const recLast = r - 1;
  box(rec, 4, recLast, 2, lastCol);
  rec.getColumn(2).width = 24;
  for (let c = 3; c <= lastCol; c++) rec.getColumn(c).width = 16;

  // ── Feuille du mois ──
  const ws = wb.addWorksheet(title);
  const n = ths.length;
  // Groupes : PRODUCTION, VENTE, STOCK (n + total chacun), puis PONÇAGE (3).
  const groups = ["PRODUCTION", "VENTE", "STOCK"];
  const groupStart = (g: number) => 2 + g * (n + 1);
  const ponc = groupStart(3);
  ws.mergeCells(1, 1, 1, ponc + 2);
  ws.getCell(1, 1).value = `Production follow up — ${title}`;
  ws.getCell(1, 1).font = { bold: true, size: 14 };
  ws.getCell(1, 1).alignment = { horizontal: "center" };
  const g2 = ws.getRow(2);
  const h3 = ws.getRow(3);
  groups.forEach((g, gi) => {
    const s = groupStart(gi);
    ws.mergeCells(2, s, 2, s + n);
    g2.getCell(s).value = g;
    labels.forEach((l, i) => (h3.getCell(s + i).value = l));
    h3.getCell(s + n).value = "Total";
  });
  ws.mergeCells(2, ponc, 2, ponc + 2);
  g2.getCell(ponc).value = "PONÇAGE";
  h3.getCell(ponc).value = "PONCES DU JOUR";
  h3.getCell(ponc + 1).value = "STOCK PONCE";
  h3.getCell(ponc + 2).value = "RESTE A PONCER";
  h3.getCell(ponc + 3).value = "";
  header(g2);
  header(h3);
  h3.height = 32;

  const put = (row: ExcelJS.Row, start: number, by: FjBy | null) => {
    if (!by) return;
    ths.forEach((t, i) => (row.getCell(start + i).value = v(by, t)));
    row.getCell(start + n).value = fjSum(by);
  };

  const dep = ws.getRow(4);
  dep.getCell(1).value = "Stock depart";
  put(dep, groupStart(2), m.opening.total);
  dep.getCell(ponc + 1).value = fjSum(m.opening.sanded);
  dep.getCell(ponc + 2).value = fjSum(m.opening.toSand);
  dep.font = { italic: true };

  r = 5;
  for (const d of m.days) {
    const row = ws.getRow(r++);
    row.getCell(1).value = new Date(`${d.date}T00:00:00Z`);
    row.getCell(1).numFmt = "dd/mm/yyyy";
    put(row, groupStart(0), d.produced);
    put(row, groupStart(1), d.out);
    put(row, groupStart(2), d.stock.total);
    row.getCell(ponc).value = fjSum(d.sandedToday);
    row.getCell(ponc + 1).value = fjSum(d.stock.sanded);
    row.getCell(ponc + 2).value = fjSum(d.stock.toSand);
    if (d.inventory) row.getCell(ponc + 3).value = "Inventaire (comptage du soir)";
  }
  const lastDay = r - 1;
  const tot = ws.getRow(r);
  tot.getCell(1).value = "Total";
  const col = (c: number) => ws.getColumn(c).letter;
  const sum = (c: number, result: number) =>
    m.days.length ? { formula: `SUM(${col(c)}5:${col(c)}${lastDay})`, result } : 0;
  for (const g of [0, 1]) {
    const by = g === 0 ? m.totals.produced : m.totals.out;
    ths.forEach((t, i) => (tot.getCell(groupStart(g) + i).value = sum(groupStart(g) + i, v(by, t))));
    tot.getCell(groupStart(g) + n).value = sum(groupStart(g) + n, fjSum(by));
  }
  tot.getCell(ponc).value = sum(ponc, fjSum(m.totals.sandedToday));
  tot.font = { bold: true };

  box(ws, 2, r, 1, ponc + 2);
  ws.getColumn(1).width = 13;
  for (let c = 2; c <= ponc + 2; c++) ws.getColumn(c).width = c >= ponc ? 14 : 9;
  ws.getColumn(ponc + 3).width = 28;
  ws.views = [{ state: "frozen", xSplit: 1, ySplit: 3 }];

  return wb;
}
