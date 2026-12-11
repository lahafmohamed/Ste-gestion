// ── Finger joint : panneaux et portes aboutés ─────────────────────────
// Calqué sur le classeur du client « Finger joint production NOVEMBRE 2026 »
// (feuilles RECAP FINGER-JOINT et NOVEMBRE 2026), puis sur son tableau des
// formats (décembre 2026 : panneau complet et portes, colonne « Quantité
// fabriquée »). On compte des PIÈCES par format ; le volume se calcule depuis
// les dimensions du format, il n'est jamais saisi. Stock à part : la
// production ne retire rien du stock d'avivés.
//
// Une pièce produite est d'abord « à poncer », puis « poncée ». Une sortie
// (vente) part toujours du stock poncé : le reste à poncer ne bouge pas.
//   à poncer = départ + produit − poncé
//   poncé    = départ + poncé − sorti
//   stock    = à poncer + poncé
// L'inventaire est une remise à zéro datée, comptage de fin de journée comme
// celui du stock d'avivés : il contient déjà les saisies de son jour, seules
// celles du lendemain ou après s'y ajoutent.

import { z } from "zod";

// ── Formats ────────────────────────────────────────────────────────────

/** Panneau complet 1,22 × 2,44 m, ou porte de 2,15 m de haut. */
export type FjFamily = "PANNEAU" | "PORTE";

export const FJ_FAMILY_LABELS: Record<FjFamily, string> = {
  PANNEAU: "Panneaux complets",
  PORTE: "Portes",
};

export type FjProduct = {
  /** Clé en base (finger_joint_line.product). */
  code: string;
  family: FjFamily;
  label: string;
  /** Dimensions en millimètres (jamais de flottant en base). */
  widthMm: number;
  lengthMm: number;
  thicknessMm: number;
};

/**
 * Catalogue des formats, dans l'ordre d'affichage. Les panneaux de 4,5 et
 * 2,5 cm sont ceux du classeur de novembre ; le 4 cm et les portes viennent
 * du tableau des formats. Les portes font toutes 4 cm : le 63 sort de la
 * presse en grande planche, coupée ensuite — on ne saisit que les portes
 * coupées.
 *
 * Ne jamais retirer ni renommer un code : l'historique le référence, et une
 * ligne au code inconnu serait ignorée du calcul. Un format qui ne se fait
 * plus reste ici ; un nouveau format s'ajoute avec un nouveau code.
 */
export const FJ_PRODUCTS: readonly FjProduct[] = [
  panel("PANNEAU_45", "Panneau 4,5 cm", 45),
  panel("PANNEAU_40", "Panneau 4 cm", 40),
  panel("PANNEAU_25", "Panneau 2,5 cm", 25),
  door("PORTE_93", "Porte 93", 930),
  door("PORTE_83", "Porte 83", 830),
  door("PORTE_73", "Porte 73", 730),
  door("PORTE_63", "Porte 63", 630),
];

/** Panneau complet : 1,22 × 2,44 m. */
function panel(code: string, label: string, thicknessMm: number): FjProduct {
  return { code, family: "PANNEAU", label, widthMm: 1220, lengthMm: 2440, thicknessMm };
}

/** Porte : 2,15 m de haut, 4 cm d'épaisseur. */
function door(code: string, label: string, widthMm: number): FjProduct {
  return { code, family: "PORTE", label, widthMm, lengthMm: 2150, thicknessMm: 40 };
}

export const FJ_PRODUCT_CODES: readonly string[] = FJ_PRODUCTS.map((p) => p.code);

const PRODUCT_BY_CODE = new Map(FJ_PRODUCTS.map((p) => [p.code, p]));

export function fjProduct(code: string): FjProduct | undefined {
  return PRODUCT_BY_CODE.get(code);
}

export function isFjProduct(code: string): boolean {
  return PRODUCT_BY_CODE.has(code);
}

/** Libellé d'un format (le code lui-même s'il est inconnu). */
export function fjProductLabel(code: string): string {
  return PRODUCT_BY_CODE.get(code)?.label ?? code;
}

/** « 0,93 × 2,15 × 0,04 » : en mètres, comme le tableau du client. */
export function fjDimsLabel(p: FjProduct): string {
  const m = (mm: number) => (mm / 1000).toLocaleString("fr-FR", { maximumFractionDigits: 3 });
  return `${m(p.widthMm)} × ${m(p.lengthMm)} × ${m(p.thicknessMm)}`;
}

/** Volume d'une pièce en mm³ (entier exact). */
function pieceMm3(code: string): number {
  const p = PRODUCT_BY_CODE.get(code);
  return p ? p.widthMm * p.lengthMm * p.thicknessMm : 0;
}

/**
 * Volume d'une répartition par format, m³. Somme en mm³ entiers puis une
 * seule division : pas de dérive d'arrondi d'une ligne à l'autre.
 */
export function fjM3(by: FjBy): number {
  let mm3 = 0;
  for (const [code, n] of Object.entries(by)) mm3 += n * pieceMm3(code);
  return mm3 / 1e9;
}

export const FingerJointKind = z.enum(["INVENTAIRE", "PRODUCTION", "SORTIE"]);
export type FingerJointKind = z.infer<typeof FingerJointKind>;

export const FJ_KIND_LABELS: Record<FingerJointKind, string> = {
  INVENTAIRE: "Inventaire",
  PRODUCTION: "Journée",
  SORTIE: "Sortie",
};

// ── Saisie ─────────────────────────────────────────────────────────────

const pieces = z.coerce.number().int().min(0).max(100_000);

/**
 * Une ligne par format. Le sens des deux nombres dépend du type :
 * - PRODUCTION : `count` pièces produites, `sanded` pièces entièrement
 *   poncées ce jour-là ;
 * - SORTIE : `count` pièces sorties (du stock poncé), `sanded` inutilisé ;
 * - INVENTAIRE : `count` pièces comptées, `sanded` dont poncées.
 */
export const fingerJointLineInput = z.object({
  product: z.string().refine(isFjProduct, "Format inconnu"),
  count: pieces,
  sanded: pieces.optional(),
});
export type FingerJointLineInput = z.infer<typeof fingerJointLineInput>;

export const fingerJointMovementCreateSchema = z
  .object({
    kind: FingerJointKind,
    movedAt: z.coerce.date(),
    reference: z.string().trim().max(60).optional(),
    note: z.string().trim().max(500).optional(),
    lines: z.array(fingerJointLineInput).min(1, "Au moins un format"),
  })
  .superRefine((d, ctx) => {
    const seen = new Set<string>();
    for (const l of d.lines) {
      if (seen.has(l.product)) {
        ctx.addIssue({ code: "custom", message: "Format en double", path: ["lines"] });
      }
      seen.add(l.product);
      if (d.kind === "INVENTAIRE" && (l.sanded ?? 0) > l.count) {
        ctx.addIssue({
          code: "custom",
          message: `${fjProductLabel(l.product)} : plus de poncées que de pièces comptées`,
          path: ["lines"],
        });
      }
    }
    const moved = d.lines.some((l) => l.count > 0 || (d.kind === "PRODUCTION" && (l.sanded ?? 0) > 0));
    if (d.kind !== "INVENTAIRE" && !moved) {
      ctx.addIssue({ code: "custom", message: "Aucune pièce saisie", path: ["lines"] });
    }
  });
export type FingerJointMovementCreateInput = z.infer<typeof fingerJointMovementCreateSchema>;

export type FingerJointLineDTO = { product: string; count: number; sanded: number };

export type FingerJointMovementDTO = {
  id: string;
  kind: FingerJointKind;
  movedAt: string;
  reference: string | null;
  note: string | null;
  /** Classeur d'origine (reprise d'historique), sinon null. */
  sourceFile: string | null;
  createdAt: string;
  createdBy: string | null;
  lines: FingerJointLineDTO[];
};

// ── Calcul ─────────────────────────────────────────────────────────────

/** Pièces par format, clé = code du format (« PORTE_93 »). */
export type FjBy = Record<string, number>;

export type FjStock = {
  /** Stock total = à poncer + poncé. */
  total: FjBy;
  sanded: FjBy;
  toSand: FjBy;
};

export type FingerJointDayDTO = {
  /** Jour UTC (= heure d'Abidjan), AAAA-MM-JJ. */
  date: string;
  /** Un inventaire ferme la journée : le stock affiché est le comptage. */
  inventory: boolean;
  produced: FjBy;
  sandedToday: FjBy;
  out: FjBy;
  /** Stock au soir du jour. */
  stock: FjStock;
};

export type FingerJointLedger = {
  /** Stock au soir du dernier jour du mois précédent. */
  opening: FjStock;
  days: FingerJointDayDTO[];
  totals: { produced: FjBy; sandedToday: FjBy; out: FjBy };
  /** Stock au soir du dernier jour saisi du mois (= départ s'il n'y en a pas). */
  closing: FjStock;
  /** Stock aujourd'hui, toutes saisies comprises. */
  current: FjStock;
  /**
   * Inventaire dans le mois : écart (clôture − départ − produit + sorti) par
   * format. null quand aucun inventaire ne tombe dans le mois.
   */
  adjustment: FjBy | null;
};

export type FingerJointMonthDTO = FingerJointLedger & {
  /** AAAA-MM */
  month: string;
  /** Mois qui portent au moins une saisie, du plus ancien au plus récent. */
  months: string[];
  /** Saisies du mois, plus récentes d'abord. */
  movements: FingerJointMovementDTO[];
};

type LedgerMovement = {
  kind: FingerJointKind;
  movedAt: Date | string;
  createdAt?: Date | string;
  lines: { product: string; count: number; sanded?: number | null }[];
};

export function fjZero(): FjBy {
  return Object.fromEntries(FJ_PRODUCT_CODES.map((c) => [c, 0]));
}

/** Somme des formats, en pièces. */
export function fjSum(by: FjBy): number {
  return Object.values(by).reduce((s, n) => s + n, 0);
}

/**
 * Formats qui portent quelque chose dans le mois (mouvement, stock au départ
 * ou en fin de mois), dans l'ordre du catalogue. Pas le stock d'aujourd'hui :
 * un format lancé en décembre n'a rien à faire dans le récap de novembre. Au
 * moins un : le premier du catalogue quand rien ne bouge.
 */
export function fjUsedProducts(l: FingerJointLedger): string[] {
  const used = FJ_PRODUCT_CODES.filter((c) => {
    if (l.opening.total[c] || l.closing.total[c]) return true;
    return l.days.some((d) => d.produced[c] || d.out[c] || d.sandedToday[c] || d.stock.total[c]);
  });
  return used.length ? used : [FJ_PRODUCT_CODES[0]];
}

/** Jour UTC d'une date (UTC = heure d'Abidjan). */
export function fjDayKey(d: Date | string): string {
  return new Date(d).toISOString().slice(0, 10);
}

/** AAAA-MM valide ? */
export function isFjMonth(m: string): boolean {
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(m);
}

type State = { sanded: FjBy; toSand: FjBy };

function snapshot(s: State): FjStock {
  const total = fjZero();
  for (const k of Object.keys(total)) total[k] = s.sanded[k] + s.toSand[k];
  return { total, sanded: { ...s.sanded }, toSand: { ...s.toSand } };
}

function add(into: FjBy, from: FjBy) {
  for (const k of Object.keys(into)) into[k] += from[k] ?? 0;
}

/**
 * Rejoue toutes les saisies, jour par jour : une ligne par jour saisi avec le
 * stock au soir de ce jour.
 */
function replay(movements: LedgerMovement[]): FingerJointDayDTO[] {
  const byDay = new Map<string, LedgerMovement[]>();
  for (const m of movements) {
    const k = fjDayKey(m.movedAt);
    const list = byDay.get(k);
    if (list) list.push(m);
    else byDay.set(k, [m]);
  }

  const state: State = { sanded: fjZero(), toSand: fjZero() };
  const days: FingerJointDayDTO[] = [];
  for (const day of [...byDay.keys()].sort()) {
    const list = byDay.get(day)!;
    const produced = fjZero();
    const sandedToday = fjZero();
    const out = fjZero();
    for (const m of list) {
      for (const l of m.lines) {
        const k = l.product;
        if (!(k in produced)) continue;
        if (m.kind === "PRODUCTION") {
          produced[k] += l.count;
          sandedToday[k] += l.sanded ?? 0;
        } else if (m.kind === "SORTIE") {
          out[k] += l.count;
        }
      }
    }
    for (const k of Object.keys(produced)) {
      state.toSand[k] += produced[k] - sandedToday[k];
      state.sanded[k] += sandedToday[k] - out[k];
    }

    // Comptage de fin de journée : il remplace ce qui vient d'être calculé.
    // Deux inventaires le même jour : le dernier saisi l'emporte.
    const inv = list
      .filter((m) => m.kind === "INVENTAIRE")
      .sort((a, b) => new Date(a.createdAt ?? 0).getTime() - new Date(b.createdAt ?? 0).getTime())
      .at(-1);
    if (inv) {
      state.sanded = fjZero();
      state.toSand = fjZero();
      for (const l of inv.lines) {
        const k = l.product;
        if (!(k in state.sanded)) continue;
        state.sanded[k] = l.sanded ?? 0;
        state.toSand[k] = l.count - (l.sanded ?? 0);
      }
    }

    days.push({ date: day, inventory: !!inv, produced, sandedToday, out, stock: snapshot(state) });
  }
  return days;
}

const EMPTY: State = { sanded: fjZero(), toSand: fjZero() };

/**
 * Journal d'un mois : départ, une ligne par jour saisi, totaux, clôture.
 * Pur (testé sur le classeur de novembre 2026) : l'API lui passe toutes les
 * saisies, il rejoue l'historique depuis le début.
 */
export function fingerJointLedger(movements: LedgerMovement[], month: string): FingerJointLedger {
  const all = replay(movements);
  const before = all.filter((d) => d.date.slice(0, 7) < month);
  const days = all.filter((d) => d.date.slice(0, 7) === month);

  const opening = before.at(-1)?.stock ?? snapshot(EMPTY);
  const closing = days.at(-1)?.stock ?? opening;
  const current = all.at(-1)?.stock ?? snapshot(EMPTY);

  const totals = { produced: fjZero(), sandedToday: fjZero(), out: fjZero() };
  for (const d of days) {
    add(totals.produced, d.produced);
    add(totals.sandedToday, d.sandedToday);
    add(totals.out, d.out);
  }

  let adjustment: FjBy | null = null;
  if (days.some((d) => d.inventory)) {
    adjustment = fjZero();
    for (const k of Object.keys(adjustment)) {
      adjustment[k] = closing.total[k] - opening.total[k] - totals.produced[k] + totals.out[k];
    }
  }

  return { opening, days, totals, closing, current, adjustment };
}

// ── Reprise d'un classeur mensuel du client ────────────────────────────
// Feuille « NOVEMBRE 2026 » : ligne « Stock depart » puis une ligne par jour.
// Colonnes saisies : B/C produits 4,5/2,5 cm, E/F vendus 4,5/2,5 cm, K
// « entièrement poncés ». Le reste (D, G, H, I, J, L) est calculé.
// Le classeur compense chaque vente par un K négatif (−7, −50) pour ne pas
// toucher le « reste à poncer » (L = L + produit − vendu − K). Le ponçage
// réel d'une ligne est donc K + vendu : 0 sur ces lignes, K partout ailleurs.

/** Formats des colonnes du classeur mensuel : panneaux 4,5 et 2,5 cm. */
export const FJ_SHEET_PRODUCTS = ["PANNEAU_45", "PANNEAU_25"] as const;

export type FjSheetRow = {
  /** Jour UTC AAAA-MM-JJ. */
  date: string;
  produced: FjBy;
  out: FjBy;
  /** Colonne K telle quelle. */
  k: number;
};

export type FjSheet = {
  /** Jour de l'inventaire de départ (veille du premier jour du mois). */
  openingDate: string;
  opening: FjBy;
  /** K de la ligne « Stock depart » : poncés dans le stock de départ. */
  openingSanded: number;
  rows: FjSheetRow[];
};

/**
 * Saisies équivalentes au classeur. Le ponçage n'y est pas ventilé par
 * épaisseur : il est porté sur `sandedProduct` (panneau 4,5 cm, seul format
 * produit en novembre 2026).
 */
export function fingerJointFromSheet(
  sheet: FjSheet,
  sandedProduct: (typeof FJ_SHEET_PRODUCTS)[number] = "PANNEAU_45",
): (LedgerMovement & { movedAt: string })[] {
  const at = (day: string) => `${day}T12:00:00.000Z`;
  const out: (LedgerMovement & { movedAt: string })[] = [
    {
      kind: "INVENTAIRE",
      movedAt: at(sheet.openingDate),
      lines: FJ_SHEET_PRODUCTS.map((p) => ({
        product: p,
        count: sheet.opening[p] ?? 0,
        sanded: p === sandedProduct ? sheet.openingSanded : 0,
      })),
    },
  ];
  for (const r of sheet.rows) {
    const sold = fjSum(r.out);
    const sanded = r.k + sold;
    if (fjSum(r.produced) > 0 || sanded !== 0) {
      out.push({
        kind: "PRODUCTION",
        movedAt: at(r.date),
        lines: FJ_SHEET_PRODUCTS.map((p) => ({
          product: p,
          count: r.produced[p] ?? 0,
          sanded: p === sandedProduct ? sanded : 0,
        })),
      });
    }
    if (sold > 0) {
      out.push({
        kind: "SORTIE",
        movedAt: at(r.date),
        lines: FJ_SHEET_PRODUCTS.map((p) => ({ product: p, count: r.out[p] ?? 0 })),
      });
    }
  }
  return out;
}
