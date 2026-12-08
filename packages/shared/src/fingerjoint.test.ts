import { describe, expect, it } from "vitest";
import {
  fingerJointFromSheet,
  fingerJointLedger,
  fingerJointMovementCreateSchema,
  fjSum,
  fjThicknessLabel,
  type FjSheet,
} from "./fingerjoint.js";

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
  opening: { "45": 76, "25": 0 },
  openingSanded: 51,
  rows: NOV.map(([d, b, c, e, f, k]) => ({
    date: day(d),
    produced: { "45": b, "25": c },
    out: { "45": e, "25": f },
    k,
  })),
};

describe("fingerJointLedger — classeur de novembre 2026", () => {
  const movements = fingerJointFromSheet(sheet);
  const nov = fingerJointLedger(movements, "2026-11");

  it("reprend le RECAP : départ 76, production 558, sorties 57, stock 577", () => {
    expect(nov.opening.total).toEqual({ "45": 76, "25": 0 });
    expect(nov.opening.sanded["45"]).toBe(51);
    expect(nov.opening.toSand["45"]).toBe(25);
    expect(fjSum(nov.totals.produced)).toBe(558);
    expect(fjSum(nov.totals.out)).toBe(57);
    expect(nov.closing.total).toEqual({ "45": 577, "25": 0 });
    expect(nov.adjustment).toBeNull();
  });

  it("ponçage réel = K + ventes : 529 poncés, 48 à poncer", () => {
    expect(nov.closing.sanded["45"]).toBe(529);
    expect(nov.closing.toSand["45"]).toBe(48);
    expect(nov.totals.sandedToday["45"]).toBe(535);
  });

  it("retombe jour par jour sur les colonnes H (stock) et L (reste à poncer)", () => {
    expect(nov.days.map((d) => [Number(d.date.slice(8)), d.stock.total["45"], d.stock.toSand["45"]])).toEqual(
      EXPECTED,
    );
  });

  it("les ventes compensées (−7, −50) ne créent pas de ponçage", () => {
    const d18 = nov.days.find((d) => d.date === day(18))!;
    expect(d18.produced["45"]).toBe(25);
    expect(d18.sandedToday["45"]).toBe(25);
    expect(d18.out["45"]).toBe(7);
  });

  it("le mois suivant part du stock de fin novembre", () => {
    const dec = fingerJointLedger(movements, "2026-12");
    expect(dec.days).toHaveLength(0);
    expect(dec.opening.total["45"]).toBe(577);
    expect(dec.closing.toSand["45"]).toBe(48);
    expect(dec.current.sanded["45"]).toBe(529);
    const oct = fingerJointLedger(movements, "2026-10");
    expect(oct.opening.total["45"]).toBe(0);
    expect(oct.closing.total["45"]).toBe(76);
  });
});

describe("fingerJointLedger — inventaire", () => {
  it("comptage de fin de journée : les saisies du même jour y sont déjà", () => {
    const l = fingerJointLedger(
      [
        { kind: "PRODUCTION", movedAt: "2026-12-01T12:00:00Z", lines: [{ thicknessMm: 45, count: 10, sanded: 0 }] },
        { kind: "PRODUCTION", movedAt: "2026-12-02T12:00:00Z", lines: [{ thicknessMm: 45, count: 25, sanded: 5 }] },
        {
          kind: "INVENTAIRE",
          movedAt: "2026-12-02T12:00:00Z",
          lines: [
            { thicknessMm: 45, count: 30, sanded: 20 },
            { thicknessMm: 25, count: 4, sanded: 4 },
          ],
        },
        { kind: "SORTIE", movedAt: "2026-12-03T12:00:00Z", lines: [{ thicknessMm: 45, count: 8 }] },
      ],
      "2026-12",
    );
    expect(l.days[1].inventory).toBe(true);
    expect(l.days[1].stock.total).toEqual({ "45": 30, "25": 4 });
    expect(l.closing.sanded).toEqual({ "45": 12, "25": 4 });
    expect(l.closing.toSand).toEqual({ "45": 10, "25": 0 });
    // 4,5 : 35 produits au soir du 02, 30 comptés → écart −5 ; 2,5 : 4 trouvés → +4
    expect(l.adjustment).toEqual({ "45": -5, "25": 4 });
  });
});

describe("fingerJointMovementCreateSchema", () => {
  const base = { movedAt: "2026-12-07T12:00:00Z" };
  it("refuse plus de poncés que de panneaux à l'inventaire", () => {
    const r = fingerJointMovementCreateSchema.safeParse({
      ...base,
      kind: "INVENTAIRE",
      lines: [{ thicknessMm: 45, count: 10, sanded: 11 }],
    });
    expect(r.success).toBe(false);
  });
  it("refuse une journée vide et une épaisseur inconnue", () => {
    expect(
      fingerJointMovementCreateSchema.safeParse({
        ...base,
        kind: "PRODUCTION",
        lines: [{ thicknessMm: 45, count: 0, sanded: 0 }],
      }).success,
    ).toBe(false);
    expect(
      fingerJointMovementCreateSchema.safeParse({
        ...base,
        kind: "SORTIE",
        lines: [{ thicknessMm: 30, count: 5 }],
      }).success,
    ).toBe(false);
  });
  it("accepte une journée de ponçage seul", () => {
    expect(
      fingerJointMovementCreateSchema.safeParse({
        ...base,
        kind: "PRODUCTION",
        lines: [{ thicknessMm: 45, count: 0, sanded: 25 }],
      }).success,
    ).toBe(true);
  });
  it("libellé d'épaisseur", () => {
    expect(fjThicknessLabel(45)).toBe("4,5 cm");
    expect(fjThicknessLabel(25)).toBe("2,5 cm");
  });
});
