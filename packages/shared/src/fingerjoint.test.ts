import { describe, expect, it } from "vitest";
import {
  FJ_PRODUCTS,
  fingerJointFromSheet,
  fingerJointLedger,
  fingerJointMovementCreateSchema,
  fjDimsLabel,
  fjM3,
  fjProduct,
  fjProductLabel,
  fjSum,
  fjUsedProducts,
  type FjBy,
  type FjSheet,
} from "./fingerjoint.js";

/** Formats non nuls seulement : les répartitions portent tout le catalogue. */
const nonZero = (by: FjBy) => Object.fromEntries(Object.entries(by).filter(([, n]) => n !== 0));

// Classeur « Finger joint production NOVEMBRE 2026 », feuille NOVEMBRE 2026 :
// [jour, B produits 4,5, C produits 2,5, E vendus 4,5, F vendus 2,5, K poncés].
const NOV: [number, number, number, number, number, number][] = [
  [2, 25, 0, 0, 0, 25],
  [3, 15, 0, 0, 0, 0],
  [4, 0, 0, 0, 0, 25],
  [5, 12, 0, 0, 0, 15],
  [7, 25, 0, 0, 0, 12],
  [8, 25, 0, 0, 0, 25],
  [9, 22, 0, 0, 0, 25],
  [10, 25, 0, 0, 0, 22],
  [11, 20, 0, 0, 0, 25],
  [12, 23, 0, 0, 0, 20],
  [13, 25, 0, 0, 0, 23],
  [14, 25, 0, 0, 0, 25],
  [16, 25, 0, 0, 0, 10],
  [17, 25, 0, 0, 0, 15],
  [18, 25, 0, 0, 0, 25],
  [18, 0, 0, 7, 0, -7],
  [19, 25, 0, 0, 0, 25],
  [19, 0, 0, 50, 0, -50],
  [20, 25, 0, 0, 0, 0],
  [21, 25, 0, 0, 0, 25],
  [23, 25, 0, 0, 0, 50],
  [24, 25, 0, 0, 0, 25],
  [25, 25, 0, 0, 0, 50],
  [26, 25, 0, 0, 0, 10],
  [27, 16, 0, 0, 0, 19],
  [28, 25, 0, 0, 0, 25],
  [30, 25, 0, 0, 0, 14],
];

// Colonnes calculées du classeur, au soir de chaque jour : [jour, H stock 4,5, L reste à poncer].
const EXPECTED: [number, number, number][] = [
  [2, 101, 25], [3, 116, 40], [4, 116, 15], [5, 128, 12], [7, 153, 25], [8, 178, 25],
  [9, 200, 22], [10, 225, 25], [11, 245, 20], [12, 268, 23], [13, 293, 25], [14, 318, 25],
  [16, 343, 40], [17, 368, 50], [18, 386, 50], [19, 361, 50], [20, 386, 75], [21, 411, 75],
  [23, 436, 50], [24, 461, 50], [25, 486, 25], [26, 511, 40], [27, 527, 37], [28, 552, 37],
  [30, 577, 48],
];

const day = (d: number) => `2026-11-${String(d).padStart(2, "0")}`;

const sheet: FjSheet = {
  openingDate: "2026-10-31",
  opening: { PANNEAU_45: 76, PANNEAU_25: 0 },
  openingSanded: 51,
  rows: NOV.map(([d, b, c, e, f, k]) => ({
    date: day(d),
    produced: { PANNEAU_45: b, PANNEAU_25: c },
    out: { PANNEAU_45: e, PANNEAU_25: f },
    k,
  })),
};

describe("fingerJointLedger — classeur de novembre 2026", () => {
  const movements = fingerJointFromSheet(sheet);
  const nov = fingerJointLedger(movements, "2026-11");

  it("reprend le RECAP : départ 76, production 558, sorties 57, stock 577", () => {
    expect(nonZero(nov.opening.total)).toEqual({ PANNEAU_45: 76 });
    expect(nov.opening.sanded.PANNEAU_45).toBe(51);
    expect(nov.opening.toSand.PANNEAU_45).toBe(25);
    expect(fjSum(nov.totals.produced)).toBe(558);
    expect(fjSum(nov.totals.out)).toBe(57);
    expect(nonZero(nov.closing.total)).toEqual({ PANNEAU_45: 577 });
    expect(nov.adjustment).toBeNull();
  });

  it("ponçage réel = K + ventes : 529 poncés, 48 à poncer", () => {
    expect(nov.closing.sanded.PANNEAU_45).toBe(529);
    expect(nov.closing.toSand.PANNEAU_45).toBe(48);
    expect(nov.totals.sandedToday.PANNEAU_45).toBe(535);
  });

  it("retombe jour par jour sur les colonnes H (stock) et L (reste à poncer)", () => {
    expect(
      nov.days.map((d) => [Number(d.date.slice(8)), d.stock.total.PANNEAU_45, d.stock.toSand.PANNEAU_45]),
    ).toEqual(EXPECTED);
  });

  it("les ventes compensées (−7, −50) ne créent pas de ponçage", () => {
    const d18 = nov.days.find((d) => d.date === day(18))!;
    expect(d18.produced.PANNEAU_45).toBe(25);
    expect(d18.sandedToday.PANNEAU_45).toBe(25);
    expect(d18.out.PANNEAU_45).toBe(7);
  });

  it("le mois suivant part du stock de fin novembre", () => {
    const dec = fingerJointLedger(movements, "2026-12");
    expect(dec.days).toHaveLength(0);
    expect(dec.opening.total.PANNEAU_45).toBe(577);
    expect(dec.closing.toSand.PANNEAU_45).toBe(48);
    expect(dec.current.sanded.PANNEAU_45).toBe(529);
    const oct = fingerJointLedger(movements, "2026-10");
    expect(oct.opening.total.PANNEAU_45).toBe(0);
    expect(oct.closing.total.PANNEAU_45).toBe(76);
  });

  it("seul le panneau 4,5 cm porte quelque chose", () => {
    expect(fjUsedProducts(nov)).toEqual(["PANNEAU_45"]);
  });

  it("un format lancé le mois suivant ne remonte pas dans le récap", () => {
    const withDoors = fingerJointLedger(
      [
        ...movements,
        { kind: "PRODUCTION", movedAt: "2026-12-02T12:00:00Z", lines: [{ product: "PORTE_93", count: 8, sanded: 0 }] },
      ],
      "2026-11",
    );
    expect(withDoors.current.total.PORTE_93).toBe(8);
    expect(fjUsedProducts(withDoors)).toEqual(["PANNEAU_45"]);
  });
});

describe("fingerJointLedger — inventaire", () => {
  it("comptage de fin de journée : les saisies du même jour y sont déjà", () => {
    const l = fingerJointLedger(
      [
        { kind: "PRODUCTION", movedAt: "2026-12-01T12:00:00Z", lines: [{ product: "PANNEAU_45", count: 10, sanded: 0 }] },
        { kind: "PRODUCTION", movedAt: "2026-12-02T12:00:00Z", lines: [{ product: "PANNEAU_45", count: 25, sanded: 5 }] },
        {
          kind: "INVENTAIRE",
          movedAt: "2026-12-02T12:00:00Z",
          lines: [
            { product: "PANNEAU_45", count: 30, sanded: 20 },
            { product: "PANNEAU_25", count: 4, sanded: 4 },
          ],
        },
        { kind: "SORTIE", movedAt: "2026-12-03T12:00:00Z", lines: [{ product: "PANNEAU_45", count: 8 }] },
      ],
      "2026-12",
    );
    expect(l.days[1].inventory).toBe(true);
    expect(nonZero(l.days[1].stock.total)).toEqual({ PANNEAU_45: 30, PANNEAU_25: 4 });
    expect(nonZero(l.closing.sanded)).toEqual({ PANNEAU_45: 12, PANNEAU_25: 4 });
    expect(nonZero(l.closing.toSand)).toEqual({ PANNEAU_45: 10 });
    // 4,5 : 35 produits au soir du 02, 30 comptés → écart −5 ; 2,5 : 4 trouvés → +4
    expect(nonZero(l.adjustment!)).toEqual({ PANNEAU_45: -5, PANNEAU_25: 4 });
  });

  it("un format absent de l'inventaire repart de zéro", () => {
    const l = fingerJointLedger(
      [
        { kind: "PRODUCTION", movedAt: "2026-12-01T12:00:00Z", lines: [{ product: "PORTE_83", count: 6, sanded: 6 }] },
        {
          kind: "INVENTAIRE",
          movedAt: "2026-12-02T12:00:00Z",
          lines: [{ product: "PANNEAU_40", count: 3, sanded: 1 }],
        },
      ],
      "2026-12",
    );
    expect(nonZero(l.closing.total)).toEqual({ PANNEAU_40: 3 });
    expect(nonZero(l.adjustment!)).toEqual({ PANNEAU_40: 3, PORTE_83: -6 });
  });
});

describe("fingerJointLedger — formats", () => {
  // Décembre : panneaux 4 cm et portes produits, poncés et sortis par format,
  // à côté du stock de 4,5 cm repris de novembre.
  const l = fingerJointLedger(
    [
      ...fingerJointFromSheet(sheet),
      {
        kind: "PRODUCTION",
        movedAt: "2026-12-02T12:00:00Z",
        lines: [
          { product: "PANNEAU_40", count: 10, sanded: 4 },
          { product: "PORTE_93", count: 8, sanded: 8 },
          { product: "PORTE_63", count: 6, sanded: 0 },
        ],
      },
      {
        kind: "PRODUCTION",
        movedAt: "2026-12-03T12:00:00Z",
        lines: [
          { product: "PANNEAU_45", count: 0, sanded: 20 },
          { product: "PORTE_63", count: 0, sanded: 6 },
        ],
      },
      {
        kind: "SORTIE",
        movedAt: "2026-12-03T12:00:00Z",
        lines: [
          { product: "PORTE_93", count: 5 },
          { product: "PANNEAU_45", count: 40 },
        ],
      },
    ],
    "2026-12",
  );

  it("tient le stock, les poncés et le reste à poncer de chaque format", () => {
    expect(nonZero(l.totals.produced)).toEqual({ PANNEAU_40: 10, PORTE_93: 8, PORTE_63: 6 });
    expect(nonZero(l.totals.out)).toEqual({ PORTE_93: 5, PANNEAU_45: 40 });
    expect(nonZero(l.closing.total)).toEqual({ PANNEAU_45: 537, PANNEAU_40: 10, PORTE_93: 3, PORTE_63: 6 });
    expect(nonZero(l.closing.sanded)).toEqual({ PANNEAU_45: 509, PANNEAU_40: 4, PORTE_93: 3, PORTE_63: 6 });
    expect(nonZero(l.closing.toSand)).toEqual({ PANNEAU_45: 28, PANNEAU_40: 6 });
    expect(fjUsedProducts(l)).toEqual(["PANNEAU_45", "PANNEAU_40", "PORTE_93", "PORTE_63"]);
  });

  it("m³ : pièces × largeur × longueur × épaisseur du format", () => {
    // 10 × 1,22 × 2,44 × 0,04 + 8 × 0,93 × 2,15 × 0,04 + 6 × 0,63 × 2,15 × 0,04
    expect(fjM3(l.totals.produced)).toBeCloseTo(1.19072 + 0.63984 + 0.32508, 9);
  });
});

describe("catalogue des formats", () => {
  it("codes uniques, dimensions du tableau du client", () => {
    const codes = FJ_PRODUCTS.map((p) => p.code);
    expect(new Set(codes).size).toBe(codes.length);
    expect(fjDimsLabel(fjProduct("PANNEAU_40")!)).toBe("1,22 × 2,44 × 0,04");
    expect(fjDimsLabel(fjProduct("PORTE_93")!)).toBe("0,93 × 2,15 × 0,04");
    expect(fjDimsLabel(fjProduct("PORTE_63")!)).toBe("0,63 × 2,15 × 0,04");
    expect(fjDimsLabel(fjProduct("PANNEAU_45")!)).toBe("1,22 × 2,44 × 0,045");
  });

  it("volume d'une pièce (code inconnu : 0)", () => {
    expect(fjM3({ PANNEAU_40: 1 })).toBeCloseTo(0.119072, 9);
    expect(fjM3({ PANNEAU_45: 1 })).toBeCloseTo(0.133956, 9);
    expect(fjM3({ PANNEAU_25: 1 })).toBeCloseTo(0.07442, 9);
    expect(fjM3({ PORTE_93: 1 })).toBeCloseTo(0.07998, 9);
    expect(fjM3({ PORTE_83: 1 })).toBeCloseTo(0.07138, 9);
    expect(fjM3({ PORTE_73: 1 })).toBeCloseTo(0.06278, 9);
    expect(fjM3({ PORTE_63: 1 })).toBeCloseTo(0.05418, 9);
    expect(fjM3({ INCONNU: 1 })).toBe(0);
  });

  it("libellés", () => {
    expect(fjProductLabel("PORTE_83")).toBe("Porte 83");
    expect(fjProductLabel("INCONNU")).toBe("INCONNU");
  });
});

describe("fingerJointMovementCreateSchema", () => {
  const base = { movedAt: "2026-12-07T12:00:00Z" };
  it("refuse plus de poncées que de pièces à l'inventaire", () => {
    const r = fingerJointMovementCreateSchema.safeParse({
      ...base,
      kind: "INVENTAIRE",
      lines: [{ product: "PANNEAU_45", count: 10, sanded: 11 }],
    });
    expect(r.success).toBe(false);
  });
  it("refuse une journée vide, un format inconnu ou en double", () => {
    expect(
      fingerJointMovementCreateSchema.safeParse({
        ...base,
        kind: "PRODUCTION",
        lines: [{ product: "PANNEAU_45", count: 0, sanded: 0 }],
      }).success,
    ).toBe(false);
    expect(
      fingerJointMovementCreateSchema.safeParse({
        ...base,
        kind: "SORTIE",
        lines: [{ product: "PORTE_103", count: 5 }],
      }).success,
    ).toBe(false);
    expect(
      fingerJointMovementCreateSchema.safeParse({
        ...base,
        kind: "SORTIE",
        lines: [
          { product: "PORTE_93", count: 5 },
          { product: "PORTE_93", count: 2 },
        ],
      }).success,
    ).toBe(false);
    // Ancienne forme (épaisseur) : refusée, plus de clé `product`.
    expect(
      fingerJointMovementCreateSchema.safeParse({
        ...base,
        kind: "SORTIE",
        lines: [{ thicknessMm: 45, count: 5 }],
      }).success,
    ).toBe(false);
  });
  it("accepte une journée de ponçage seul et une sortie de portes", () => {
    expect(
      fingerJointMovementCreateSchema.safeParse({
        ...base,
        kind: "PRODUCTION",
        lines: [{ product: "PANNEAU_45", count: 0, sanded: 25 }],
      }).success,
    ).toBe(true);
    expect(
      fingerJointMovementCreateSchema.safeParse({
        ...base,
        kind: "SORTIE",
        lines: [{ product: "PORTE_73", count: 12 }],
      }).success,
    ).toBe(true);
  });
});
