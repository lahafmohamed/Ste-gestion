// Reprend l'historique 2026 tenu dans les classeurs Numbers du client
// (scripts/data/historique-2026.json, produit par extract-numbers-historique.py).
//
// Les classeurs ne gardent qu'un RÉSUMÉ PAR CAMION : pas de billes une à une,
// pas de pièces débitées. Or le site dérive tout des relevés et des sessions.
// Chaque camion absent de la base est donc créé avec des lignes de synthèse :
//   · étalage Ø   : une ligne par bille, au volume moyen (total ÷ nb de billes)
//                   — le compte de billes et le cubage diamètre restent justes ;
//   · billonnage  : une seule ligne, le cubage circonférence du camion ;
//   · débitage    : une session « camion entier », une ligne par taille et par
//                   longueur (LONG / SHORT), volume du classeur, 0 pièce.
// Rien n'y est mesuré : dimensions des billes vides, dimensions des avivés
// nominales (elles ne servent qu'à ranger le volume dans la bonne taille).
//
// Additif et rejouable : un camion déjà en base (même B/L) n'est jamais touché,
// il est seulement comparé au classeur. Les prix d'un contrat existant ne sont
// complétés que là où la fiche est vide — sauf le sous-cubage, repris du classeur.
//
// Paiements : chaque règlement des feuilles « COMPTE IBE » (et du tableau
// SODEFOR du contrat 14) devient un bon de paiement. Le classeur tient un seul
// compte Ibrahim (cubage Ø + sous-cubage) ; le site, deux postes. Répartition :
// une ligne libellée « sous cubage » va au poste Sous-cubage ; les autres
// soldent d'abord le poste Ibrahim, le surplus va au Sous-cubage jusqu'à son
// dû, et ce qui dépasse encore reste sur Ibrahim (payé au-delà).
//
//   pnpm --filter @ste/api exec tsx scripts/import-historique-numbers.mts            (essai à blanc)
//   pnpm --filter @ste/api exec tsx scripts/import-historique-numbers.mts --apply
import "dotenv/config";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Prisma, PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();
const APPLY = process.argv.includes("--apply");
const dataPath = fileURLToPath(new URL("./data/historique-2026.json", import.meta.url));

// ── Forme du JSON extrait ───────────────────────────────────────────────
type FileTruck = {
  rank: number;
  bl: string;
  billes: number[];
  bdrM3: number | null;
  diaM3: number | null;
  girthM3: number | null;
  debiteM3: number | null;
  mainM3: number | null;
  band15M3: number | null;
  oneInchM3: number | null;
  longM3: number | null;
  shortM3: number | null;
};
type Sciage = { bl: string | null; totalM3: number; sizes: Record<string, number> };
type Table = {
  name: string;
  kind: string;
  trucks?: FileTruck[];
  byRank?: Record<string, Sciage>;
  values?: Record<string, number>;
  rows?: Record<string, number | string | null>[];
  entries?: AccountEntry[] | SodeforEntry[];
  lines?: { label: string; cfa: number }[];
};
type AccountEntry = {
  date: string | null;
  cubageM3: number | null;
  dueCfa: number | null;
  paidCfa: number | null;
  label: string | null;
};
type SodeforEntry = {
  date: string | null;
  sodefor: number | null;
  sodeforPlus: number | null;
  reforestation: number | null;
  other: number | null;
  label: string | null;
};
type Sheet = { name: string; tables: Table[] };
type SourceFile = { file: string; sheets: Sheet[] };

// ── Classeur → contrat du site ──────────────────────────────────────────
// 029 et 030 : le site ne connaissait que la seconde tranche (« NI ») ; le
// classeur du client tient les deux tranches comme un seul contrat.
type Target = {
  match: RegExp;
  code: string;
  /** Feuilles par parcelle (A3-2026-14) : la parcelle du camion = nom de la feuille. */
  parcelFromSheet?: boolean;
  create?: { forest: string | null; status: "OPEN" | "CLOSED"; note: string | null };
  /** Forêt et parcelle lues au classeur, posées sur une fiche existante qui les a vides. */
  fiche?: { forest: string; parcel: string };
};
const TARGETS: Target[] = [
  {
    match: /^A3-2026-14\b/,
    code: "A3-2026-14",
    parcelFromSheet: true,
    create: {
      forest: "SANGOUE",
      status: "CLOSED",
      note:
        "Contrat à la tige (10 296 tiges) sur trois parcelles : 146-98/4A, 146-99/04, 146-03/02. " +
        "Historique repris des classeurs Numbers : résumé par camion, sans détail bille ni pièce.",
    },
  },
  { match: /^A3-2026-029\b/, code: "A3-2026-029 NI" },
  { match: /^A3-2026-030\b/, code: "A3-2026-030 NI" },
  // Fiche 042 créée sans forêt ni parcelle ; le classeur (« KASA », feuille 70-2002/04) les donne.
  { match: /^A3-2026-042\b/, code: "A3-2026-042", fiche: { forest: "KASSA", parcel: "70-2002/04" } },
  { match: /^A3-2026-057\b/, code: "A3-2026-057" },
  {
    match: /^A3-2026-062\b/,
    code: "A3-2026-062",
    create: { forest: "SANAIMBO", status: "OPEN", note: null },
  },
];

/** Immatriculation inconnue des classeurs — champ obligatoire. */
const HISTORY_REGISTRATION = "HISTORIQUE";
/** Les classeurs ne datent pas les camions : date nominale, ordre des B/L conservé. */
const HISTORY_DAY = new Date("2026-01-01T12:00:00");
const RUN_NOTE = (bl: string) => `Historique Numbers — B/L ${bl} (résumé par taille)`;

// Dimensions nominales par taille (largeur, épaisseur en pouces) : elles
// retombent sur le même code par classifySize et dans la bonne bande d'épaisseur.
const SIZE_DIMS: Record<string, { w: number; t: number; group: "MAIN" | "SIDE" | "ONE_INCH" }> = {
  '7"+': { w: 7, t: 3, group: "MAIN" },
  "6x4": { w: 6, t: 4, group: "MAIN" },
  "6x3": { w: 6, t: 3, group: "MAIN" },
  "5x4": { w: 5, t: 4, group: "MAIN" },
  "5x3": { w: 5, t: 3, group: "MAIN" },
  "4x3": { w: 4, t: 3, group: "SIDE" },
  '2"': { w: 4, t: 2, group: "SIDE" },
  '1.5"': { w: 4, t: 1.5, group: "SIDE" },
  '1"': { w: 4, t: 1, group: "ONE_INCH" },
  // Classeur sans détail par taille : colonne MAIN SIZE = tout ce qui fait 3" et plus.
  '3"+': { w: 6, t: 3, group: "MAIN" },
};
/** Champs de la fiche contrat complétés depuis le classeur — seulement s'ils sont vides. */
const PRICE_KEYS = [
  "sodeforPrice",
  "ibrahimPrice",
  "transportPrice",
  "cubagePrice",
  "woodBudget",
  "companyBudget",
  "exportBudget",
  // Prix de vente et taux du classeur : valeurs proposées à la saisie d'une vente.
  "sellingPriceUsd",
  "usdCfaRate",
  // Forfaits SODEFOR du « FULL COST ANALYSIS ».
  "feeSodeforR",
  "feeSodeforPlus",
  "feeReforestation",
] as const;
/**
 * Champs où le classeur prime sur la fiche. Sous-cubage : le compte Ibrahim du
 * classeur montre ce qui a été facturé (46 camions × 115 000 = 5 290 000 au 042
 * et au 057), pas la fiche saisie à 100 000 ou 120 000 — décidé le 2026-11-25.
 * SODEFOR : forfait sur le quota, au prix du « FULL COST ANALYSIS » (40 000),
 * pas le tout compris de 55 000 du tableau des prix — décidé le 2026-11-26.
 */
const FILE_WINS: readonly string[] = ["cubagePrice", "sodeforPrice"];
/** Reboisement SODEFOR (« R ») par m³ de quota : écrit à part aux classeurs 057 et 062. */
const SODEFOR_R_PER_M3 = 2500;
/** Un champ de la fiche prend la valeur du classeur s'il est vide, ou si le classeur prime. */
const takesFileValue = (key: string, current: number, fromFile: number) =>
  fromFile > 0 && current !== fromFile && (current === 0 || FILE_WINS.includes(key));
const LONG_FT = 7; // ≥ 6,5 ft
const SHORT_FT = 6;

const r6 = (n: number) => Math.round(n * 1e6) / 1e6;
const m3 = (n: number) => n.toFixed(3);
const fcfa = (n: number) => n.toLocaleString("fr-FR");

// ── Lecture du classeur ─────────────────────────────────────────────────
function tablesOf(f: SourceFile, kind: string): { sheet: string; table: Table }[] {
  return f.sheets.flatMap((s) =>
    s.tables.filter((t) => t.kind === kind).map((table) => ({ sheet: s.name, table }))
  );
}

type PlannedTruck = FileTruck & { parcel: string | null; sciage: Sciage | null };

function trucksOf(f: SourceFile, t: Target): PlannedTruck[] {
  const out: PlannedTruck[] = [];
  for (const { sheet, table } of tablesOf(f, "trucks")) {
    for (const tr of table.trucks ?? []) {
      out.push({ ...tr, parcel: t.parcelFromSheet ? sheet : null, sciage: null });
    }
  }
  if (t.parcelFromSheet) return out;
  // Tableau SCIAGE → camion par le B/L : les deux tableaux ne sont pas toujours
  // tenus dans le même ordre (lignes interverties, lignes sautées). Un B/L
  // inconnu est une faute de frappe (177442 pour 197442) : là, le rang tranche.
  const rows = Object.entries(tablesOf(f, "sciage")[0]?.table.byRank ?? {});
  const byBl = new Map(out.map((tr) => [tr.bl, tr]));
  for (const [, s] of rows) {
    const tr = s.bl ? byBl.get(s.bl) : undefined;
    if (tr) tr.sciage = s;
  }
  for (const [rank, s] of rows) {
    if (s.bl && byBl.has(s.bl)) continue;
    const tr = out.find((x) => x.rank === Number(rank));
    if (tr && !tr.sciage) tr.sciage = s;
  }
  return out;
}

/** Lignes d'avivés de synthèse d'un camion : par taille, puis LONG / SHORT au prorata. */
function sawnLinesOf(tr: PlannedTruck) {
  const bySize: [string, number][] = tr.sciage
    ? Object.entries(tr.sciage.sizes)
    : [
        ['3"+', tr.mainM3 ?? 0],
        ['1.5"', tr.band15M3 ?? 0],
        ['1"', tr.oneInchM3 ?? 0],
      ];
  const long = tr.longM3 ?? 0;
  const short = tr.shortM3 ?? 0;
  const longShare = long + short > 0 ? long / (long + short) : 1;
  const lines: Prisma.SawnLineCreateWithoutRunInput[] = [];
  for (const [code, v] of bySize) {
    if (!(v > 0)) continue;
    const dims = SIZE_DIMS[code];
    if (!dims) throw new Error(`Taille inconnue dans le classeur : ${code}`);
    const vLong = r6(v * longShare);
    const parts: [number, number][] = [
      [LONG_FT, vLong],
      [SHORT_FT, r6(v - vLong)],
    ];
    for (const [lengthFt, volume] of parts) {
      if (!(volume > 0)) continue;
      lines.push({
        position: lines.length + 1,
        lengthFt: lengthFt.toFixed(3),
        widthIn: dims.w.toFixed(3),
        thicknessIn: dims.t.toFixed(3),
        count: 0,
        sizeCode: code,
        sizeGroup: dims.group,
        volumeM3: volume.toFixed(6),
      });
    }
  }
  return lines;
}

/** Billes de synthèse : `count` lignes au volume moyen, la dernière absorbe l'arrondi. */
function diaLogsOf(totalM3: number, count: number) {
  const each = r6(totalM3 / count);
  return Array.from({ length: count }, (_, i) => ({
    position: i + 1,
    volumeM3: (i === count - 1 ? r6(totalM3 - each * (count - 1)) : each).toFixed(6),
  }));
}

// ── Paiements lus dans le classeur ──────────────────────────────────────
type VoucherLine = { key: "IBRAHIM" | "CUBAGE" | "SODEFOR" | "FEE_SODEFOR_PLUS"; amount: number };
type PlannedVoucher = {
  tag: string;
  paidAt: Date;
  method: "CASH" | "CHEQUE" | "TRANSFER";
  methodKnown: boolean;
  reference: string | null;
  note: string;
  lines: VoucherLine[];
};

const SOUS_CUBAGE = /sous\s*-?\s*cubage/i;
// Mouvements d'une parcelle à l'autre du même contrat (A3-2026-14) : somme nulle.
const INTERNAL_TRANSFER = /transf|extra de/i;

function accountOf(f: SourceFile) {
  const tables = tablesOf(f, "ibrahimAccount");
  let ibrahimDue = 0;
  let sousCubageDue = 0;
  const payments: { table: string; index: number; e: AccountEntry }[] = [];
  let transfers = 0;
  for (const { table } of tables) {
    (table.entries as AccountEntry[]).forEach((e, index) => {
      if (e.dueCfa != null) {
        if (e.cubageM3 != null) ibrahimDue += e.dueCfa;
        else sousCubageDue += e.dueCfa;
      } else if (e.paidCfa != null) {
        if (INTERNAL_TRANSFER.test(e.label ?? "")) transfers += e.paidCfa;
        else payments.push({ table: table.name, index, e });
      }
    });
  }
  if (Math.abs(transfers) > 0.5) throw new Error(`${f.file} : virements internes non soldés (${transfers})`);
  return { ibrahimDue, sousCubageDue, payments, multi: tables.length > 1 };
}

function methodOf(label: string | null): { method: PlannedVoucher["method"]; known: boolean } {
  const l = (label ?? "").toLowerCase();
  if (/ch[eè]ck|ch[eè]que/.test(l)) return { method: "CHEQUE", known: true };
  if (/cash|esp[eè]ce/.test(l)) return { method: "CASH", known: true };
  if (/d[eé]p[oô]t/.test(l)) return { method: "TRANSFER", known: true };
  return { method: "CASH", known: false };
}

/** Date de la ligne ; à défaut celle écrite dans le libellé (« DE 20 million 14 huillet »). */
function dateOf(e: { date: string | null; label: string | null }): Date {
  if (e.date) return new Date(`${e.date}T12:00:00`);
  if (/14\s+[hj]uillet/i.test(e.label ?? "")) return new Date("2026-07-14T12:00:00");
  throw new Error(`Paiement sans date : ${JSON.stringify(e)}`);
}

function vouchersOf(f: SourceFile, code: string): PlannedVoucher[] {
  const acc = accountOf(f);
  const short = code.replace(/^A3-2026-/, "");
  const out: PlannedVoucher[] = [];
  const voucher = (
    tag: string,
    source: string,
    e: { date: string | null; label: string | null },
    lines: VoucherLine[]
  ) => {
    const label = e.label?.trim() || null;
    const m = methodOf(label);
    out.push({
      tag,
      paidAt: dateOf(e),
      method: m.method,
      methodKnown: m.known,
      reference: label ? label.slice(0, 60) : null,
      note:
        `${tag} ${source}` +
        (label ? ` · « ${label} »` : "") +
        (m.known ? "" : " · mode de règlement non précisé au classeur"),
      lines: lines.filter((l) => l.amount > 0),
    });
  };

  // Compte Ibrahim, dans l'ordre des dates.
  const labelled = acc.payments
    .filter((p) => SOUS_CUBAGE.test(p.e.label ?? ""))
    .reduce((s, p) => s + p.e.paidCfa!, 0);
  let ibrahimLeft = acc.ibrahimDue;
  let sousCubageLeft = Math.max(acc.sousCubageDue - labelled, 0);
  const ordered = [...acc.payments].sort((a, b) => dateOf(a.e).getTime() - dateOf(b.e).getTime());
  for (const p of ordered) {
    const amount = p.e.paidCfa!;
    const tag = `[Historique Numbers ${short}·${p.table}·${p.index}]`;
    const source = `Compte Ibrahim${acc.multi ? ` ${p.table}` : ""}`;
    if (SOUS_CUBAGE.test(p.e.label ?? "")) {
      voucher(tag, source, p.e, [{ key: "CUBAGE", amount }]);
      continue;
    }
    const toIbrahim = Math.min(amount, ibrahimLeft);
    const toSousCubage = Math.min(amount - toIbrahim, sousCubageLeft);
    ibrahimLeft -= toIbrahim;
    sousCubageLeft -= toSousCubage;
    voucher(tag, source, p.e, [
      // Ce qui dépasse les deux dûs reste sur Ibrahim : payé au-delà.
      { key: "IBRAHIM", amount: amount - toSousCubage },
      { key: "CUBAGE", amount: toSousCubage },
    ]);
  }

  // Règlements SODEFOR (tableau tenu au seul contrat 14).
  const sodefor = (tablesOf(f, "sodeforPayments")[0]?.table.entries ?? []) as SodeforEntry[];
  sodefor.forEach((e, index) => {
    voucher(`[Historique Numbers ${short}·SODEFOR·${index}]`, "Règlement SODEFOR", e, [
      { key: "SODEFOR", amount: e.sodefor ?? 0 },
      { key: "FEE_SODEFOR_PLUS", amount: e.sodeforPlus ?? 0 },
    ]);
  });
  return out;
}

// ── Paramètres du contrat lus dans le classeur ──────────────────────────
function contractTerms(f: SourceFile, trucks: PlannedTruck[]) {
  const prices = tablesOf(f, "prices")[0]?.table.values ?? {};
  const budgets = tablesOf(f, "budgets").map((b) => b.table.values ?? {});
  const sumBudget = (k: string) => budgets.reduce((s, b) => s + (b[k] ?? 0), 0);
  const overview = (tablesOf(f, "overview")[0]?.table.rows ?? []).filter((r) => r.label);
  const sumOverview = (k: string) => overview.reduce((s, r) => s + (Number(r[k]) || 0), 0);
  const quotaFromFile = sumOverview("M3");
  const sodeforPlus = (tablesOf(f, "sodeforPayments")[0]?.table.entries ?? []) as SodeforEntry[];
  // Le prix de sous-cubage figure au tableau des prix de tous les classeurs,
  // mais n'est facturé que si le compte Ibrahim en porte la ligne (pas au 14).
  const sousCubageDue = accountOf(f).sousCubageDue > 0;
  // « FULL COST ANALYSIS » : SODEFOR et ses frais sont des forfaits sur le quota.
  // Deux présentations : « SODEFOR » + « SODEFOR RBMNT » séparés (057, 062), ou
  // « SODEFOR & R » d'un bloc (029, 030, 042) — le R y vaut 2 500 par m³.
  // Contrat à la tige (14) : pas de quota en m³, le prix du tableau reste.
  const cost = new Map(
    (tablesOf(f, "costAnalysis")[0]?.table.lines ?? []).map((l) => [l.label.toUpperCase(), l.cfa])
  );
  let sodeforBase = 0;
  let feeSodeforR = 0;
  if (quotaFromFile > 0 && cost.has("SODEFOR")) {
    sodeforBase = cost.get("SODEFOR")! / quotaFromFile;
    feeSodeforR = cost.get("SODEFOR RBMNT") ?? 0;
  } else if (quotaFromFile > 0 && cost.has("SODEFOR & R")) {
    feeSodeforR = SODEFOR_R_PER_M3 * quotaFromFile;
    sodeforBase = (cost.get("SODEFOR & R")! - feeSodeforR) / quotaFromFile;
  }
  return {
    feeSodeforR,
    feeReforestation: cost.get("REBOISSEMENT") ?? 0,
    /** Poste sans équivalent sur le site : repris en dépense ajoutée. */
    inventory: cost.get("INVENTAIRE") ?? 0,
    feeSodeforPlus:
      cost.get("SODEFOR +") ?? sodeforPlus.reduce((s, e) => s + (e.sodeforPlus ?? 0), 0),
    // Contrat à la tige : pas de m³ au contrat → le cubage brousse exploité.
    quotaM3: quotaFromFile > 0 ? quotaFromFile : r6(trucks.reduce((s, t) => s + (t.bdrM3 ?? 0), 0)),
    trucksPlanned: sumOverview("TOTAL TRUCKS"),
    sodeforPrice: sodeforBase > 0 ? sodeforBase : (prices["SODEFOR PRICE"] ?? 0),
    ibrahimPrice: prices["IBRAHIM"] ?? 0,
    transportPrice: prices["TRANSPORT"] ?? 0,
    cubagePrice: sousCubageDue ? (prices["- CUBAGE"] ?? 0) : 0,
    woodBudget: sumBudget("WOOD BUDGET"),
    companyBudget: sumBudget("COMPANY BUDGET"),
    exportBudget: sumBudget("EXPORT BUDGET"),
    sellingPriceUsd: prices["SELLING PRICE"] ?? 0,
    usdCfaRate: prices["USD CFA RATE"] ?? 0,
    expectedProfit: budgets.some((b) => "EXPECTED PROFIT" in b) ? sumBudget("EXPECTED PROFIT") : null,
  };
}

// ── Déroulé ─────────────────────────────────────────────────────────────
const source = JSON.parse(readFileSync(dataPath, "utf8")) as { files: SourceFile[] };
console.log(`Source : ${dataPath}`);
console.log(APPLY ? "Mode   : ÉCRITURE\n" : "Mode   : essai à blanc (rien n'est écrit)\n");

// Tous les camions en base, par B/L : un B/L ne doit pas entrer deux fois.
const dbTrucks = await prisma.truck.findMany({
  select: {
    id: true,
    deliveryNote: true,
    declaredFieldM3: true,
    declaredLogCount: true,
    contract: { select: { code: true } },
    measurements: { select: { context: true, logs: { select: { volumeM3: true } } } },
    productionRuns: { select: { run: { select: { lines: { select: { volumeM3: true } }, _count: { select: { trucks: true } } } } } },
  },
});
const dbByBl = new Map(dbTrucks.filter((t) => t.deliveryNote).map((t) => [t.deliveryNote!, t]));

type Plan = {
  target: Target;
  file: string;
  terms: ReturnType<typeof contractTerms>;
  toCreate: PlannedTruck[];
  vouchers: PlannedVoucher[];
  /** Dépenses ajoutées à créer (postes du classeur sans ligne calculée sur le site). */
  extras: { tag: string; label: string; amount: number }[];
};
const plans: Plan[] = [];

for (const f of source.files) {
  const target = TARGETS.find((t) => t.match.test(f.file));
  if (!target) {
    if (f.sheets.length > 0) console.log(`(classeur ignoré : ${f.file})\n`);
    continue;
  }
  const trucks = trucksOf(f, target);
  const terms = contractTerms(f, trucks);
  const existing = await prisma.contract.findUnique({ where: { code: target.code } });
  console.log(`━━ ${f.file}  →  contrat ${target.code}${existing ? "" : "  (à créer)"}`);
  if (!existing && !target.create) throw new Error(`Contrat ${target.code} introuvable en base`);

  // Reboisement déjà saisi à la main sur le site (dépense ajoutée) : le forfait
  // du classeur ne reprend que le reste, pour ne pas le compter deux fois.
  if (existing && terms.feeReforestation > 0) {
    const manual = await prisma.contractExpense.aggregate({
      where: { contractId: existing.id, label: { contains: "reboi", mode: "insensitive" } },
      _sum: { amount: true },
    });
    const already = Number(manual._sum.amount ?? 0);
    if (already > 0) {
      console.log(
        `  · reboisement : classeur ${fcfa(terms.feeReforestation)}, dont ${fcfa(already)} déjà en dépense ajoutée`
      );
      terms.feeReforestation = Math.max(terms.feeReforestation - already, 0);
    }
  }
  const short = target.code.replace(/^A3-2026-/, "");
  const wantedExtras =
    terms.inventory > 0
      ? [{ tag: `[Historique Numbers ${short}·INVENTAIRE]`, label: "Inventaire", amount: terms.inventory }]
      : [];
  const knownExtras =
    wantedExtras.length > 0
      ? await prisma.contractExpense.findMany({
          where: { OR: wantedExtras.map((x) => ({ note: { contains: x.tag } })) },
          select: { note: true },
        })
      : [];
  const extras = wantedExtras.filter((x) => !knownExtras.some((k) => k.note?.includes(x.tag)));

  const toCreate: PlannedTruck[] = [];
  let same = 0;
  for (const tr of trucks) {
    const db = dbByBl.get(tr.bl);
    if (!db) {
      toCreate.push(tr);
      continue;
    }
    // Déjà saisi sur le site : la base fait foi, on signale seulement les écarts.
    if (db.contract.code !== target.code) {
      console.log(`  ! B/L ${tr.bl} déjà en base sous ${db.contract.code} — laissé tel quel`);
      continue;
    }
    const sum = (ctx: string) =>
      db.measurements
        .filter((m) => m.context === ctx)
        .reduce((s, m) => s + m.logs.reduce((x, l) => x + Number(l.volumeM3), 0), 0);
    const sawn = db.productionRuns.reduce(
      (s, pr) => s + pr.run.lines.reduce((x, l) => x + Number(l.volumeM3), 0) / pr.run._count.trucks,
      0
    );
    const gaps: string[] = [];
    const cmp = (label: string, base: number, file: number | null, tol: number) => {
      if (file == null || !(file > 0) || !(base > 0)) return;
      if (Math.abs(base - file) > tol) gaps.push(`${label} base ${m3(base)} / classeur ${m3(file)}`);
    };
    cmp("brousse", Number(db.declaredFieldM3 ?? 0), tr.bdrM3, 0.0015);
    cmp("Ø", sum("YARD_DIAMETER"), tr.diaM3, 0.02);
    cmp("circ", sum("YARD_GIRTH"), tr.girthM3, 0.02);
    cmp("débité", sawn, tr.debiteM3, 0.02);
    if (gaps.length > 0) console.log(`  ≠ B/L ${tr.bl} : ${gaps.join(" · ")}`);
    else same += 1;
  }

  const sumOf = (k: keyof FileTruck) => toCreate.reduce((s, t) => s + (Number(t[k]) || 0), 0);
  console.log(
    `  classeur ${trucks.length} camions · déjà en base ${trucks.length - toCreate.length} (${same} sans écart) · à reprendre ${toCreate.length}`
  );
  if (toCreate.length > 0) {
    const billes = toCreate.reduce((s, t) => s + t.billes.reduce((a, b) => a + b, 0), 0);
    const sawnTotal = toCreate.reduce(
      (s, t) => s + sawnLinesOf(t).reduce((x, l) => x + Number(l.volumeM3), 0),
      0
    );
    console.log(
      `  à reprendre : B/L ${toCreate[0].bl} … ${toCreate[toCreate.length - 1].bl} · ${billes} billes · ` +
        `brousse ${m3(sumOf("bdrM3"))} · Ø ${m3(sumOf("diaM3"))} · circ ${m3(sumOf("girthM3"))} · débité ${m3(sawnTotal)} m³`
    );
    for (const t of toCreate) {
      const lines = sawnLinesOf(t).reduce((x, l) => x + Number(l.volumeM3), 0);
      if (t.debiteM3 && Math.abs(lines - t.debiteM3) > 0.005) {
        console.log(`    ~ B/L ${t.bl} : tailles ${m3(lines)} / colonne Débité ${m3(t.debiteM3)}`);
      }
    }
  }
  if (existing) {
    const changes: string[] = [];
    if (toCreate.length > 0 && Number(existing.quotaM3) !== terms.quotaM3) {
      changes.push(`quota ${m3(Number(existing.quotaM3))} → ${m3(terms.quotaM3)} m³`);
    }
    if (existing.trucksPlanned === 0 && terms.trucksPlanned > 0) {
      changes.push(`camions prévus → ${terms.trucksPlanned}`);
    }
    for (const k of PRICE_KEYS) {
      const current = Number(existing[k]);
      if (takesFileValue(k, current, terms[k])) {
        changes.push(`${k} ${current > 0 ? `${fcfa(current)} ` : ""}→ ${fcfa(terms[k])}`);
      } else if (terms[k] > 0 && current !== terms[k]) {
        console.log(`  · ${k} : fiche ${fcfa(Number(existing[k]))} / classeur ${fcfa(terms[k])} — fiche gardée`);
      }
    }
    if (target.fiche && !existing.forest) changes.push(`forêt → ${target.fiche.forest}`);
    if (target.fiche && !existing.parcel) changes.push(`parcelle → ${target.fiche.parcel}`);
    if (changes.length > 0) console.log(`  fiche contrat : ${changes.join(" · ")}`);
    for (const x of extras) console.log(`  dépense à ajouter : ${x.label} ${fcfa(x.amount)}`);
  } else {
    console.log(
      `  nouveau contrat : quota ${m3(terms.quotaM3)} m³ · ${terms.trucksPlanned} camions prévus · ` +
        `SODEFOR ${fcfa(terms.sodeforPrice)} · Ibrahim ${fcfa(terms.ibrahimPrice)} · ` +
        `transport ${fcfa(terms.transportPrice)} · sous-cubage ${fcfa(terms.cubagePrice)}` +
        (terms.feeSodeforPlus > 0 ? ` · SODEFOR + ${fcfa(terms.feeSodeforPlus)}` : "")
    );
  }
  // Bons de paiement absents de la base (repérés par leur marque en tête de note).
  const planned = vouchersOf(f, target.code);
  const known =
    planned.length > 0
      ? await prisma.paymentVoucher.findMany({
          where: { OR: planned.map((v) => ({ note: { startsWith: v.tag } })) },
          select: { note: true },
        })
      : [];
  const vouchers = planned.filter((v) => !known.some((k) => k.note?.startsWith(v.tag)));
  if (planned.length > 0) {
    const acc = accountOf(f);
    const paid = (key: string) =>
      planned.reduce(
        (s, v) => s + v.lines.filter((l) => l.key === key).reduce((x, l) => x + l.amount, 0),
        0
      );
    console.log(
      `  paiements : ${planned.length} au classeur · ${planned.length - vouchers.length} déjà en base · à créer ${vouchers.length}`
    );
    console.log(
      `    Ibrahim dû ${fcfa(acc.ibrahimDue)} / réglé ${fcfa(paid("IBRAHIM"))} · ` +
        `sous-cubage dû ${fcfa(acc.sousCubageDue)} / réglé ${fcfa(paid("CUBAGE"))}` +
        (paid("SODEFOR") + paid("FEE_SODEFOR_PLUS") > 0
          ? ` · SODEFOR réglé ${fcfa(paid("SODEFOR"))} · SODEFOR + réglé ${fcfa(paid("FEE_SODEFOR_PLUS"))}`
          : "")
    );
    for (const v of vouchers) {
      console.log(
        `    ${v.paidAt.toLocaleDateString("fr-FR")} ${v.method}${v.methodKnown ? "" : "?"} ` +
          v.lines.map((l) => `${l.key} ${fcfa(l.amount)}`).join(" + ") +
          (v.reference ? `  « ${v.reference} »` : "")
      );
    }
  }
  console.log("");
  plans.push({ target, file: f.file, terms, toCreate, vouchers, extras });
}

if (!APPLY) {
  console.log("(essai à blanc — relancer avec --apply pour écrire)");
  await prisma.$disconnect();
  process.exit(0);
}

// ── Écriture, d'un bloc ─────────────────────────────────────────────────
// Ordre des B/L = ordre d'arrivée : une minute d'écart garde le Daily Truck Log trié.
const order = new Map(
  plans
    .flatMap((p) => p.toCreate.map((t) => t.bl))
    .sort((a, b) => Number(a) - Number(b))
    .map((bl, i) => [bl, i])
);
const stats = { contracts: 0, trucks: 0, logs: 0, runs: 0, lines: 0, vouchers: 0, extras: 0 };
const contractIdByCode = new Map<string, string>();

await prisma.$transaction(
  async (tx) => {
    for (const p of plans) {
      const { terms } = p;
      let contract = await tx.contract.findUnique({ where: { code: p.target.code } });
      if (!contract) {
        contract = await tx.contract.create({
          data: {
            code: p.target.code,
            year: 2026,
            status: p.target.create!.status,
            note: p.target.create!.note,
            forest: p.target.create!.forest,
            quotaM3: terms.quotaM3.toFixed(6),
            trucksPlanned: terms.trucksPlanned,
            sodeforPrice: terms.sodeforPrice,
            ibrahimPrice: terms.ibrahimPrice,
            transportPrice: terms.transportPrice,
            cubagePrice: terms.cubagePrice,
            feeSodeforR: terms.feeSodeforR,
            feeReforestation: terms.feeReforestation,
            feeSodeforPlus: terms.feeSodeforPlus,
            woodBudget: terms.woodBudget,
            companyBudget: terms.companyBudget,
            exportBudget: terms.exportBudget,
            sellingPriceUsd: terms.sellingPriceUsd,
            usdCfaRate: terms.usdCfaRate,
            expectedProfit: terms.expectedProfit,
          },
        });
        stats.contracts += 1;
      } else {
        const data: Prisma.ContractUpdateInput = {};
        if (p.toCreate.length > 0 && Number(contract.quotaM3) !== terms.quotaM3) {
          data.quotaM3 = terms.quotaM3.toFixed(6);
        }
        if (contract.trucksPlanned === 0 && terms.trucksPlanned > 0) {
          data.trucksPlanned = terms.trucksPlanned;
        }
        for (const k of PRICE_KEYS) {
          if (takesFileValue(k, Number(contract[k]), terms[k])) data[k] = terms[k];
        }
        if (p.target.fiche && !contract.forest) data.forest = p.target.fiche.forest;
        if (p.target.fiche && !contract.parcel) data.parcel = p.target.fiche.parcel;
        if (Object.keys(data).length > 0) {
          await tx.contract.update({ where: { id: contract.id }, data });
        }
      }

      contractIdByCode.set(p.target.code, contract.id);

      for (const x of p.extras) {
        await tx.contractExpense.create({
          data: {
            contractId: contract.id,
            label: x.label,
            amount: x.amount.toFixed(2),
            expenseDate: contract.signedAt ?? HISTORY_DAY,
            // La marque sert à ne pas recréer la dépense ; en fin de note, elle
            // ne gêne pas la lecture à l'écran.
            note: `Repris du classeur (FULL COST ANALYSIS) ${x.tag}`,
          },
        });
        stats.extras += 1;
      }

      for (const tr of p.toCreate) {
        const at = new Date(HISTORY_DAY.getTime() + (order.get(tr.bl) ?? 0) * 60_000);
        const billes = tr.billes.reduce((a, b) => a + b, 0);
        const truck = await tx.truck.create({
          data: {
            contractId: contract.id,
            registration: HISTORY_REGISTRATION,
            deliveryNote: tr.bl,
            parcel: tr.parcel ?? contract.parcel,
            origin: contract.origin,
            declaredFieldM3: tr.bdrM3 != null ? tr.bdrM3.toFixed(6) : null,
            declaredLogCount: billes || null,
            arrivedAt: at,
          },
        });
        stats.trucks += 1;

        if (tr.diaM3 && billes > 0) {
          const m = await tx.logMeasurement.create({
            data: { truckId: truck.id, context: "YARD_DIAMETER", measuredAt: at },
          });
          const logs = diaLogsOf(tr.diaM3, billes).map((l) => ({ ...l, measurementId: m.id }));
          await tx.log.createMany({ data: logs });
          stats.logs += logs.length;
        }
        if (tr.girthM3) {
          await tx.logMeasurement.create({
            data: {
              truckId: truck.id,
              context: "YARD_GIRTH",
              measuredAt: at,
              logs: { create: [{ position: 1, volumeM3: tr.girthM3.toFixed(6) }] },
            },
          });
          stats.logs += 1;
        }
        const lines = sawnLinesOf(tr);
        if (lines.length > 0) {
          await tx.productionRun.create({
            data: {
              contractId: contract.id,
              producedAt: at,
              note: RUN_NOTE(tr.bl),
              lines: { create: lines },
              // Pas de billons cochés : camion entier passé à la scie.
              trucks: { create: [{ truckId: truck.id }] },
            },
          });
          stats.runs += 1;
          stats.lines += lines.length;
        }
      }
    }

    // Bons dans l'ordre des dates, tous contrats confondus : la numérotation
    // BP suit la chronologie.
    const vouchers = plans
      .flatMap((p) => p.vouchers.map((v) => ({ v, contractId: contractIdByCode.get(p.target.code)! })))
      .sort((a, b) => a.v.paidAt.getTime() - b.v.paidAt.getTime());
    for (const { v, contractId } of vouchers) {
      await tx.paymentVoucher.create({
        data: {
          contractId,
          paidAt: v.paidAt,
          method: v.method,
          reference: v.reference,
          note: v.note.slice(0, 300),
          total: v.lines.reduce((s, l) => s + l.amount, 0).toFixed(2),
          payments: {
            create: v.lines.map((l) => ({
              contractId,
              key: l.key,
              amount: l.amount.toFixed(2),
              paidAt: v.paidAt,
            })),
          },
        },
      });
      stats.vouchers += 1;
    }
  },
  { timeout: 600_000, maxWait: 20_000 }
);

console.log(
  `✓ ${stats.contracts} contrats créés · ${stats.trucks} camions · ${stats.logs} lignes de relevé · ` +
    `${stats.runs} sessions de débitage (${stats.lines} lignes) · ${stats.vouchers} bons de paiement · ` +
    `${stats.extras} dépenses ajoutées`
);
await prisma.$disconnect();
