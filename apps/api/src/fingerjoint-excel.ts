import ExcelJS from "exceljs";
import {
  FJ_PRODUCTS,
  fjM3,
  fjProductLabel,
  fjSum,
  fjUsedProducts,
  type FingerJointMonthDTO,
  type FjBy,
} from "@ste/shared";

// ── Classeur « Finger joint production », mise en page du client ──────
// RECAP FINGER-JOINT : une ligne par format, comme le tableau des formats du
// client (Width, Length, Thickness en mètres, Quantité fabriquée), puis le
// stock du mois et les m³ — en formules, avec leur résultat. Feuille du mois :
// une ligne par jour — production, vente, stock par format, puis le ponçage
// (poncés du jour, stock poncé, reste à poncer) et les m³. Le classeur du
// client compensait chaque vente par un « poncé » négatif ; ici la vente sort
// du stock poncé, les colonnes de ponçage n'ont plus de nombre négatif.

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

const M3_FMT = "0.000";
/** 1.22, 2.44, 0.04, 0.045 : les décimales utiles, sans zéros de traîne. */
const DIM_FMT = "0.00#";

/** « PORTE 93 », « PANNEAU 4,5 CM » : en-têtes du classeur. */
const head = (code: string) => fjProductLabel(code).toUpperCase();

export function fingerJointWorkbook(m: FingerJointMonthDTO): ExcelJS.Workbook {
  const wb = new ExcelJS.Workbook();
  const title = fjMonthTitle(m.month);
  const v = (by: FjBy, code: string) => by[code] ?? 0;

  // ── Récap : une ligne par format (tout le catalogue, mise en page stable) ──
  const rec = wb.addWorksheet("RECAP FINGER-JOINT");
  const recCols = [
    "FORMAT",
    "WIDTH (m)",
    "LENGTH (m)",
    "THICKNESS (m)",
    "STOCK DEPART",
    "QUANTITE FABRIQUEE",
    "SORTIE DU MOIS",
    ...(m.adjustment ? ["ECART INVENTAIRE"] : []),
    "STOCK RESTANT",
    "DONT PONCES",
    "RESTE A PONCER",
    "M³ FABRIQUES",
    "M³ EN STOCK",
  ] as const;
  type RecCol = (typeof recCols)[number];
  const at = (name: RecCol) => 2 + recCols.indexOf(name);
  const L = (name: RecCol) => rec.getColumn(at(name)).letter;
  const recLast = 2 + recCols.length - 1;

  rec.mergeCells(2, 2, 2, recLast);
  rec.getCell(2, 2).value = `RESUME PRODUCTION ${title}`;
  rec.getCell(2, 2).font = { bold: true, size: 14 };
  rec.getCell(2, 2).alignment = { horizontal: "center" };
  const rh = rec.getRow(4);
  recCols.forEach((c, i) => (rh.getCell(2 + i).value = c));
  header(rh);
  rh.height = 32;

  let r = 5;
  for (const p of FJ_PRODUCTS) {
    const row = rec.getRow(r);
    const c = p.code;
    const dims = `${L("WIDTH (m)")}${r}*${L("LENGTH (m)")}${r}*${L("THICKNESS (m)")}${r}`;
    row.getCell(at("FORMAT")).value = head(c);
    row.getCell(at("WIDTH (m)")).value = p.widthMm / 1000;
    row.getCell(at("LENGTH (m)")).value = p.lengthMm / 1000;
    row.getCell(at("THICKNESS (m)")).value = p.thicknessMm / 1000;
    for (const k of ["WIDTH (m)", "LENGTH (m)", "THICKNESS (m)"] as const) {
      row.getCell(at(k)).numFmt = DIM_FMT;
    }
    row.getCell(at("STOCK DEPART")).value = v(m.opening.total, c);
    row.getCell(at("QUANTITE FABRIQUEE")).value = v(m.totals.produced, c);
    row.getCell(at("SORTIE DU MOIS")).value = v(m.totals.out, c);
    if (m.adjustment) row.getCell(at("ECART INVENTAIRE")).value = v(m.adjustment, c);
    // Stock restant = départ + fabriqué − sorti (± écart d'inventaire).
    const stock =
      `${L("STOCK DEPART")}${r}+${L("QUANTITE FABRIQUEE")}${r}-${L("SORTIE DU MOIS")}${r}` +
      (m.adjustment ? `+${L("ECART INVENTAIRE")}${r}` : "");
    row.getCell(at("STOCK RESTANT")).value = { formula: stock, result: v(m.closing.total, c) };
    row.getCell(at("DONT PONCES")).value = v(m.closing.sanded, c);
    row.getCell(at("RESTE A PONCER")).value = v(m.closing.toSand, c);
    row.getCell(at("M³ FABRIQUES")).value = {
      formula: `${L("QUANTITE FABRIQUEE")}${r}*${dims}`,
      result: fjM3({ [c]: v(m.totals.produced, c) }),
    };
    row.getCell(at("M³ EN STOCK")).value = {
      formula: `${L("STOCK RESTANT")}${r}*${dims}`,
      result: fjM3({ [c]: v(m.closing.total, c) }),
    };
    row.getCell(at("M³ FABRIQUES")).numFmt = M3_FMT;
    row.getCell(at("M³ EN STOCK")).numFmt = M3_FMT;
    r++;
  }
  const firstRec = 5;
  const lastRec = r - 1;
  const tot = rec.getRow(r);
  tot.getCell(at("FORMAT")).value = "TOTAL";
  // Colonnes totalisées (les dimensions ne s'additionnent pas).
  const sums: Partial<Record<RecCol, number>> = {
    "STOCK DEPART": fjSum(m.opening.total),
    "QUANTITE FABRIQUEE": fjSum(m.totals.produced),
    "SORTIE DU MOIS": fjSum(m.totals.out),
    "ECART INVENTAIRE": m.adjustment ? fjSum(m.adjustment) : 0,
    "STOCK RESTANT": fjSum(m.closing.total),
    "DONT PONCES": fjSum(m.closing.sanded),
    "RESTE A PONCER": fjSum(m.closing.toSand),
    "M³ FABRIQUES": fjM3(m.totals.produced),
    "M³ EN STOCK": fjM3(m.closing.total),
  };
  for (const name of recCols) {
    const result = sums[name];
    if (result === undefined) continue;
    const cell = tot.getCell(at(name));
    cell.value = { formula: `SUM(${L(name)}${firstRec}:${L(name)}${lastRec})`, result };
    if (name.startsWith("M³")) cell.numFmt = M3_FMT;
  }
  tot.font = { bold: true };
  box(rec, 4, r, 2, recLast);
  rec.getColumn(at("FORMAT")).width = 20;
  for (let c = at("WIDTH (m)"); c <= recLast; c++) rec.getColumn(c).width = 13;

  // ── Feuille du mois : formats qui portent quelque chose ce mois-ci ──
  const ws = wb.addWorksheet(title);
  const products = fjUsedProducts(m);
  const n = products.length;
  // Groupes : PRODUCTION, VENTE, STOCK (n + total chacun), PONÇAGE (3), m³ (2).
  const groups = ["PRODUCTION", "VENTE", "STOCK"];
  const groupStart = (g: number) => 2 + g * (n + 1);
  const ponc = groupStart(3);
  const vol = ponc + 3;
  const last = vol + 1;
  ws.mergeCells(1, 1, 1, last);
  ws.getCell(1, 1).value = `Production follow up — ${title}`;
  ws.getCell(1, 1).font = { bold: true, size: 14 };
  ws.getCell(1, 1).alignment = { horizontal: "center" };
  const g2 = ws.getRow(2);
  const h3 = ws.getRow(3);
  groups.forEach((g, gi) => {
    const s = groupStart(gi);
    ws.mergeCells(2, s, 2, s + n);
    g2.getCell(s).value = g;
    products.forEach((p, i) => (h3.getCell(s + i).value = head(p)));
    h3.getCell(s + n).value = "Total";
  });
  ws.mergeCells(2, ponc, 2, ponc + 2);
  g2.getCell(ponc).value = "PONÇAGE";
  h3.getCell(ponc).value = "PONCES DU JOUR";
  h3.getCell(ponc + 1).value = "STOCK PONCE";
  h3.getCell(ponc + 2).value = "RESTE A PONCER";
  ws.mergeCells(2, vol, 2, last);
  g2.getCell(vol).value = "VOLUME";
  h3.getCell(vol).value = "M³ PRODUITS";
  h3.getCell(last).value = "M³ EN STOCK";
  header(g2);
  header(h3);
  h3.height = 32;

  const put = (row: ExcelJS.Row, start: number, by: FjBy | null) => {
    if (!by) return;
    products.forEach((p, i) => (row.getCell(start + i).value = v(by, p)));
    row.getCell(start + n).value = fjSum(by);
  };
  const m3 = (cell: ExcelJS.Cell, value: number | ExcelJS.CellFormulaValue) => {
    cell.value = value;
    cell.numFmt = M3_FMT;
  };

  const dep = ws.getRow(4);
  dep.getCell(1).value = "Stock depart";
  put(dep, groupStart(2), m.opening.total);
  dep.getCell(ponc + 1).value = fjSum(m.opening.sanded);
  dep.getCell(ponc + 2).value = fjSum(m.opening.toSand);
  m3(dep.getCell(last), fjM3(m.opening.total));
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
    m3(row.getCell(vol), fjM3(d.produced));
    m3(row.getCell(last), fjM3(d.stock.total));
    if (d.inventory) row.getCell(last + 1).value = "Inventaire (comptage du soir)";
  }
  const lastDay = r - 1;
  const total = ws.getRow(r);
  total.getCell(1).value = "Total";
  const col = (c: number) => ws.getColumn(c).letter;
  const sum = (c: number, result: number) =>
    m.days.length ? { formula: `SUM(${col(c)}5:${col(c)}${lastDay})`, result } : 0;
  for (const g of [0, 1]) {
    const by = g === 0 ? m.totals.produced : m.totals.out;
    products.forEach((p, i) => (total.getCell(groupStart(g) + i).value = sum(groupStart(g) + i, v(by, p))));
    total.getCell(groupStart(g) + n).value = sum(groupStart(g) + n, fjSum(by));
  }
  total.getCell(ponc).value = sum(ponc, fjSum(m.totals.sandedToday));
  m3(total.getCell(vol), sum(vol, fjM3(m.totals.produced)));
  total.font = { bold: true };

  box(ws, 2, r, 1, last);
  ws.getColumn(1).width = 13;
  for (let c = 2; c < ponc; c++) ws.getColumn(c).width = 10;
  for (let c = ponc; c <= last; c++) ws.getColumn(c).width = 14;
  ws.getColumn(last + 1).width = 28;
  ws.views = [{ state: "frozen", xSplit: 1, ySplit: 3 }];

  return wb;
}
