// ── Finger joint : panneaux aboutés ───────────────────────────────────
// Calqué sur le classeur du client « Finger joint production NOVEMBRE 2026 »
// (feuilles RECAP FINGER-JOINT et NOVEMBRE 2026). On compte des PANNEAUX par
// épaisseur (4,5 cm, 2,5 cm), sans volume. Stock à part : la production ne
// retire rien du stock d'avivés.
//
// Un panneau produit est d'abord « à poncer », puis « poncé ». Une sortie
// (vente) part toujours du stock poncé : le reste à poncer ne bouge pas.
//   à poncer = départ + produit − poncé
//   poncé    = départ + poncé − sorti
//   stock    = à poncer + poncé
// L'inventaire est une remise à zéro datée, comptage de fin de journée comme
// celui du stock d'avivés : il contient déjà les saisies de son jour, seules
// celles du lendemain ou après s'y ajoutent.

import { z } from "zod";

/** Épaisseurs fabriquées, en millimètres (jamais de flottant en base). */
export const FJ_THICKNESSES_MM = [45, 25] as const;
export type FjThicknessMm = (typeof FJ_THICKNESSES_MM)[number];

/** 45 → « 4,5 cm ». */
export function fjThicknessLabel(mm: number): string {
  return `${(mm / 10).toLocaleString("fr-FR", { maximumFractionDigits: 1 })} cm`;
}

export const FingerJointKind = z.enum(["INVENTAIRE", "PRODUCTION", "SORTIE"]);
export type FingerJointKind = z.infer<typeof FingerJointKind>;

export const FJ_KIND_LABELS: Record<FingerJointKind, string> = {
  INVENTAIRE: "Inventaire",
  PRODUCTION: "Journée",
  SORTIE: "Sortie",
};

// ── Saisie ─────────────────────────────────────────────────────────────

const panels = z.coerce.number().int().min(0).max(100_000);

/**
 * Une ligne par épaisseur. Le sens des deux nombres dépend du type :
 * - PRODUCTION : `count` panneaux produits, `sanded` panneaux entièrement
 *   poncés ce jour-là ;
 * - SORTIE : `count` panneaux sortis (du stock poncé), `sanded` inutilisé ;
 * - INVENTAIRE : `count` panneaux comptés, `sanded` dont poncés.
 */
export const fingerJointLineInput = z.object({
  thicknessMm: z.coerce
    .number()
    .int()
    .refine((v) => (FJ_THICKNESSES_MM as readonly number[]).includes(v), "Épaisseur inconnue"),
  count: panels,
  sanded: panels.optional(),
});
export type FingerJointLineInput = z.infer<typeof fingerJointLineInput>;

export const fingerJointMovementCreateSchema = z
  .object({
    kind: FingerJointKind,
    movedAt: z.coerce.date(),
    reference: z.string().trim().max(60).optional(),
    note: z.string().trim().max(500).optional(),
    lines: z.array(fingerJointLineInput).min(1, "Au moins une épaisseur"),
  })
  .superRefine((d, ctx) => {
    const seen = new Set<number>();
    for (const l of d.lines) {
      if (seen.has(l.thicknessMm)) {
        ctx.addIssue({ code: "custom", message: "Épaisseur en double", path: ["lines"] });
      }
      seen.add(l.thicknessMm);
      if (d.kind === "INVENTAIRE" && (l.sanded ?? 0) > l.count) {
        ctx.addIssue({
          code: "custom",
          message: `${fjThicknessLabel(l.thicknessMm)} : plus de poncés que de panneaux comptés`,
          path: ["lines"],
        });
      }
    }
    const moved = d.lines.some((l) => l.count > 0 || (d.kind === "PRODUCTION" && (l.sanded ?? 0) > 0));
    if (d.kind !== "INVENTAIRE" && !moved) {
      ctx.addIssue({ code: "custom", message: "Aucun panneau saisi", path: ["lines"] });
    }
  });
export type FingerJointMovementCreateInput = z.infer<typeof fingerJointMovementCreateSchema>;

export type FingerJointLineDTO = { thicknessMm: number; count: number; sanded: number };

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

/** Panneaux par épaisseur, clé = millimètres (« 45 »). */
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
   * épaisseur. null quand aucun inventaire ne tombe dans le mois.
   */
  adjustment: FjBy | null;
};

export type FingerJointMonthDTO = FingerJointLedger & {
  /** AAAA-MM */
  month: string;
  /** Mois qui portent au moins une saisie, du plus ancien au plus récent. */
  months: string[];
  thicknesses: number[];
  /** Saisies du mois, plus récentes d'abord. */
  movements: FingerJointMovementDTO[];
};

type LedgerMovement = {
  kind: FingerJointKind;
  movedAt: Date | string;
  createdAt?: Date | string;
  lines: { thicknessMm: number; count: number; sanded?: number | null }[];
};

export function fjZero(): FjBy {
  return Object.fromEntries(FJ_THICKNESSES_MM.map((t) => [String(t), 0]));
}

/** Somme des épaisseurs. */
export function fjSum(by: FjBy): number {
  return Object.values(by).reduce((s, n) => s + n, 0);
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
        const k = String(l.thicknessMm);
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
        const k = String(l.thicknessMm);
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
 * épaisseur : il est porté sur `sandedThicknessMm` (4,5 cm, seule épaisseur
 * produite en novembre 2026).
 */
export function fingerJointFromSheet(
  sheet: FjSheet,
  sandedThicknessMm: FjThicknessMm = 45,
): (LedgerMovement & { movedAt: string })[] {
  const at = (day: string) => `${day}T12:00:00.000Z`;
  const sk = String(sandedThicknessMm);
  const out: (LedgerMovement & { movedAt: string })[] = [
    {
      kind: "INVENTAIRE",
      movedAt: at(sheet.openingDate),
      lines: FJ_THICKNESSES_MM.map((t) => ({
        thicknessMm: t,
        count: sheet.opening[String(t)] ?? 0,
        sanded: String(t) === sk ? sheet.openingSanded : 0,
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
        lines: FJ_THICKNESSES_MM.map((t) => ({
          thicknessMm: t,
          count: r.produced[String(t)] ?? 0,
          sanded: String(t) === sk ? sanded : 0,
        })),
      });
    }
    if (sold > 0) {
      out.push({
        kind: "SORTIE",
        movedAt: at(r.date),
        lines: FJ_THICKNESSES_MM.map((t) => ({ thicknessMm: t, count: r.out[String(t)] ?? 0 })),
      });
    }
  }
  return out;
}
