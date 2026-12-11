// Reprend un classeur mensuel « Finger joint production <MOIS> <ANNÉE> » du
// client (feuilles RECAP FINGER-JOINT et <MOIS> <ANNÉE>).
//
// Feuille du mois : ligne « Stock depart », puis une ligne par jour. Seules
// les colonnes SAISIES sont lues — B/C produits 4,5/2,5 cm, E/F vendus
// 4,5/2,5 cm, K « entièrement poncés » ; le reste est calculé (formules
// matricielles) et ne sert qu'au contrôle. Conversion : fingerJointFromSheet
// (packages/shared) — inventaire la veille du 1er du mois, une journée par
// ligne, une sortie par vente ; ponçage réel = K + vendu (le classeur
// compense chaque vente par un K négatif).
//
// Rejouable : les saisies déjà reprises de ce fichier (même nom) sont
// remplacées dans la même transaction, jamais doublées.
//
// Colonnes 4,5 / 2,5 cm = formats PANNEAU_45 / PANNEAU_25 (1,22 × 2,44 m).
//
//   pnpm --filter @ste/api exec tsx scripts/import-finger-joint.mts "<classeur.xlsx>"          (essai à blanc)
//   pnpm --filter @ste/api exec tsx scripts/import-finger-joint.mts "<classeur.xlsx>" --apply
import "dotenv/config";
import { basename } from "node:path";
import ExcelJS from "exceljs";
import { PrismaClient } from "@prisma/client";
import {
  fingerJointFromSheet,
  fingerJointLedger,
  fjSum,
  type FjSheet,
  type FjSheetRow,
} from "@ste/shared";

const prisma = new PrismaClient();
const APPLY = process.argv.includes("--apply");
const file = process.argv.slice(2).find((a) => !a.startsWith("--"));
if (!file) {
  console.error("Usage : import-finger-joint.mts <classeur.xlsx> [--apply]");
  process.exit(1);
}

function num(v: ExcelJS.CellValue): number {
  if (v == null || v === "") return 0;
  if (typeof v === "number") return v;
  if (typeof v === "string") {
    const n = Number(v.replace(",", ".").trim());
    if (Number.isFinite(n)) return n;
    throw new Error(`Nombre attendu, lu « ${v} »`);
  }
  if (typeof v === "object" && "result" in v) return num(v.result as ExcelJS.CellValue);
  throw new Error(`Nombre attendu, lu ${JSON.stringify(v)}`);
}

function text(v: ExcelJS.CellValue): string {
  if (v == null) return "";
  if (typeof v === "object" && "richText" in v) return v.richText.map((t) => t.text).join("");
  return String(v).trim();
}

const norm = (s: string) => s.toUpperCase().replace(/\s+/g, "").replace(",", ".");

const wb = new ExcelJS.Workbook();
await wb.xlsx.readFile(file);

// Feuille du mois : celle qui porte « Stock depart » en colonne A.
const ws = wb.worksheets.find((s) =>
  [...Array(10).keys()].some((i) => /stock\s*d[ée]part/i.test(text(s.getCell(i + 1, 1).value))),
);
if (!ws) throw new Error("Aucune feuille avec une ligne « Stock depart » en colonne A");

// En-têtes attendus (ligne au-dessus de « Stock depart ») : B/C et E/F = 4.5cm/2.5cm, K = poncés.
let startRow = 0;
for (let r = 1; r <= 10; r++) {
  if (/stock\s*d[ée]part/i.test(text(ws.getCell(r, 1).value))) startRow = r;
}
const hdr = (c: string) => norm(text(ws.getCell(`${c}${startRow - 1}`).value));
const expected: [string, string][] = [
  ["B", "4.5CM"],
  ["C", "2.5CM"],
  ["E", "4.5CM"],
  ["F", "2.5CM"],
];
for (const [c, h] of expected) {
  if (hdr(c) !== h) throw new Error(`En-tête ${c}${startRow - 1} : « ${h} » attendu, lu « ${hdr(c)} »`);
}
if (!hdr("K").includes("PONC")) throw new Error(`En-tête K${startRow - 1} : colonne des poncés attendue`);

const rows: FjSheetRow[] = [];
const warnings: string[] = [];
for (let r = startRow + 1; r <= ws.rowCount; r++) {
  const a = ws.getCell(r, 1).value;
  if (!(a instanceof Date)) {
    if (text(a)) break; // ligne « Total »
    continue;
  }
  const row: FjSheetRow = {
    date: a.toISOString().slice(0, 10),
    produced: {
      PANNEAU_45: num(ws.getCell(`B${r}`).value),
      PANNEAU_25: num(ws.getCell(`C${r}`).value),
    },
    out: { PANNEAU_45: num(ws.getCell(`E${r}`).value), PANNEAU_25: num(ws.getCell(`F${r}`).value) },
    k: num(ws.getCell(`K${r}`).value),
  };
  if (row.produced.PANNEAU_25 || row.out.PANNEAU_25) {
    warnings.push(`${row.date} : du 2,5 cm — le ponçage (non ventilé) est quand même porté sur le 4,5 cm`);
  }
  if (row.k + fjSum(row.out) < 0) warnings.push(`${row.date} : ponçage réel négatif (K ${row.k})`);
  rows.push(row);
}
if (rows.length === 0) throw new Error("Aucune ligne datée sous « Stock depart »");

const first = rows[0].date;
const month = first.slice(0, 7);
if (rows.some((r) => r.date.slice(0, 7) !== month)) throw new Error("Lignes de plusieurs mois");
const openingDate = new Date(Date.UTC(+month.slice(0, 4), +month.slice(5, 7) - 1, 0))
  .toISOString()
  .slice(0, 10);

const sheet: FjSheet = {
  openingDate,
  opening: {
    PANNEAU_45: num(ws.getCell(`B${startRow}`).value),
    PANNEAU_25: num(ws.getCell(`C${startRow}`).value),
  },
  openingSanded: num(ws.getCell(`K${startRow}`).value),
  rows,
};
const movements = fingerJointFromSheet(sheet);
const ledger = fingerJointLedger(movements, month);

console.log(`Feuille « ${ws.name} » : ${rows.length} lignes, ${month}`);
console.log(
  `  départ ${fjSum(ledger.opening.total)} (dont ${fjSum(ledger.opening.sanded)} poncés)` +
    ` · produit ${fjSum(ledger.totals.produced)} · sorti ${fjSum(ledger.totals.out)}` +
    ` · poncé ${fjSum(ledger.totals.sandedToday)}`,
);
console.log(
  `  stock fin de mois ${fjSum(ledger.closing.total)} · poncé ${fjSum(ledger.closing.sanded)}` +
    ` · reste à poncer ${fjSum(ledger.closing.toSand)}`,
);
console.log(
  `  ${movements.length} saisies : ${movements.filter((m) => m.kind === "PRODUCTION").length} journées,` +
    ` ${movements.filter((m) => m.kind === "SORTIE").length} sorties, 1 inventaire au ${openingDate}`,
);

// Contrôle : colonnes calculées du classeur (valeurs en cache) jour par jour.
let mismatches = 0;
const byDate = new Map(ledger.days.map((d) => [d.date, d]));
for (let r = startRow + 1; r <= ws.rowCount; r++) {
  const a = ws.getCell(r, 1).value;
  if (!(a instanceof Date)) continue;
  const d = byDate.get(a.toISOString().slice(0, 10));
  if (!d) continue; // ligne toute à zéro : aucune saisie ce jour-là
  const cachedStock = num(ws.getCell(`J${r}`).value);
  const cachedToSand = num(ws.getCell(`L${r}`).value);
  // Deux lignes le même jour : le classeur montre l'état ligne à ligne, le
  // site au soir du jour — seule la dernière ligne du jour se compare.
  const next = ws.getCell(r + 1, 1).value;
  if (next instanceof Date && next.getTime() === a.getTime()) continue;
  if (cachedStock !== fjSum(d.stock.total) || cachedToSand !== fjSum(d.stock.toSand)) {
    mismatches++;
    console.log(
      `  ≠ ${d.date} : classeur stock ${cachedStock} / à poncer ${cachedToSand},` +
        ` site ${fjSum(d.stock.total)} / ${fjSum(d.stock.toSand)}`,
    );
  }
}
console.log(mismatches ? `  ${mismatches} jour(s) en écart avec le classeur` : "  contrôle jour par jour : identique au classeur");
for (const w of warnings) console.log(`  ! ${w}`);

const sourceFile = basename(file);
const existing = await prisma.fingerJointMovement.count({ where: { sourceFile } });
const monthStart = new Date(`${openingDate}T00:00:00Z`);
const monthEnd = new Date(Date.UTC(+month.slice(0, 4), +month.slice(5, 7), 1));
const others = await prisma.fingerJointMovement.count({
  where: { sourceFile: { not: sourceFile }, movedAt: { gte: monthStart, lt: monthEnd } },
});
const othersNull = await prisma.fingerJointMovement.count({
  where: { sourceFile: null, movedAt: { gte: monthStart, lt: monthEnd } },
});
if (existing) console.log(`  ${existing} saisies déjà reprises de « ${sourceFile} » : remplacées`);
if (others + othersNull) {
  console.log(`  ! ${others + othersNull} autres saisies sur la même période : elles s'ajouteront`);
}

if (!APPLY) {
  console.log("\nEssai à blanc — relancer avec --apply pour enregistrer.");
  await prisma.$disconnect();
  process.exit(0);
}

await prisma.$transaction(async (tx) => {
  await tx.fingerJointMovement.deleteMany({ where: { sourceFile } });
  for (const m of movements) {
    await tx.fingerJointMovement.create({
      data: {
        kind: m.kind,
        movedAt: new Date(m.movedAt),
        note: m.kind === "INVENTAIRE" ? `Stock de départ ${ws.name}` : null,
        sourceFile,
        lines: {
          create: m.lines
            .map((l) => ({ product: l.product, count: l.count, sanded: l.sanded ?? 0 }))
            .filter((l) => m.kind === "INVENTAIRE" || l.count > 0 || l.sanded > 0),
        },
      },
    });
  }
});
console.log(`\nEnregistré : ${movements.length} saisies.`);
await prisma.$disconnect();
