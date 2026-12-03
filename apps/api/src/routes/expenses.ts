import type { FastifyInstance } from "fastify";
import { Prisma } from "@prisma/client";
import {
  contractExpenseCreateSchema,
  expenseBonusCreateSchema,
  expenseTransferSchema,
  paymentVoucherCreateSchema,
  voucherNumber,
  type AccountEventDTO,
  type ComputedExpenseDTO,
  type ExpenseBonusDTO,
  type ExpenseItemDTO,
  type ExpenseItemStatus,
  type ExpenseRowDTO,
  type PaymentVoucherDTO,
} from "@ste/shared";
import { prisma } from "../prisma.js";
import { ensureContractOpen } from "../contract-lock.js";

// ── Dépenses du contrat ─────────────────────────────────────────────────
// Les paramètres de prix (termes) ne servaient qu'aux suggestions de dûs.
// Ici ils deviennent des lignes de dépense calculées sur les quantités
// réalisées (F7/F8) ; les dépenses imprévues s'ajoutent à la main en dessous.
//
// Unités (FORMULAS.md F7) :
//   SODEFOR   × m³ du quota (forfait du contrat ; m³ brousse si le quota est vide)
//   Ibrahim   × m³ étalé Ø (cubage parc au diamètre — truckCostCfa)
//   Transport × camions entrés          Sous-cubage × camions prévus
//   1"        × m³ de 1" débité
// Sous-cubage : facturé d'avance sur tout le contrat (compte Ibrahim du client :
// 46 × 115 000 au 057 alors que 22 camions étaient entrés) — décidé le
// 2026-11-26. Les camions entrés ne comptent que s'ils dépassent le prévu.
// SODEFOR : même logique, payé sur le quota signé et non sur la brousse sortie
// (« FULL COST ANALYSIS » du client : 2 000 m³ × 40 000 au 030 pour 2 254 m³
// exploités) — décidé le 2026-11-26. Ses frais (R, +, reboisement) sont des
// forfaits à part, repris du classeur.
//
// Bonus (2026-11-26) : le patron ajoute parfois une somme à Ibrahim sans
// toucher au prix au m³. Un bonus (`expense_bonus`) s'additionne au dû de son
// poste. Une avance n'a pas de table : c'est un paiement au-delà du dû — même
// sur un poste encore à zéro —, résorbé quand le dû monte, reporté sur un autre
// contrat, ou soldé par un bonus.
// Company / Export retirés des paramètres de prix (2026-10-21) : plus de ligne.
// Frais SODEFOR (R, +, reboisement) retirés de la fiche (2026-10-26) : la ligne
// ne reste que si le contrat en avait un montant ou un règlement (historique).

/** Quantités réalisées du contrat, mêmes règles que le résumé. */
async function contractQuantities(contractId: string) {
  const [trucks, logs, sawnLines] = await Promise.all([
    prisma.truck.findMany({
      where: { contractId },
      select: { id: true, declaredFieldM3: true, packingLogs: { select: { volumeM3: true } } },
    }),
    prisma.log.findMany({
      where: {
        measurement: { truck: { contractId }, context: { in: ["FIELD", "YARD_DIAMETER"] } },
      },
      select: { volumeM3: true, measurement: { select: { context: true, truckId: true } } },
    }),
    prisma.sawnLine.findMany({
      where: { run: { contractId } },
      select: { volumeM3: true, sizeGroup: true },
    }),
  ]);

  const fieldByTruck = new Map<string, number>();
  let diaM3 = 0;
  for (const l of logs) {
    const v = Number(l.volumeM3);
    if (l.measurement.context === "FIELD") {
      const tid = l.measurement.truckId;
      fieldByTruck.set(tid, (fieldByTruck.get(tid) ?? 0) + v);
    } else {
      diaM3 += v;
    }
  }

  // Brousse par camion : étalage brousse 1-par-1 → packing list → déclaré.
  let brousseM3 = 0;
  for (const t of trucks) {
    const field = fieldByTruck.get(t.id) ?? 0;
    const packing = t.packingLogs.reduce((s, p) => s + Number(p.volumeM3), 0);
    brousseM3 += field > 0 ? field : packing > 0 ? packing : Number(t.declaredFieldM3 ?? 0);
  }

  let oneInchM3 = 0;
  for (const l of sawnLines) {
    if (l.sizeGroup === "ONE_INCH") oneInchM3 += Number(l.volumeM3);
  }

  return { trucksEntered: trucks.length, brousseM3, diaM3, oneInchM3 };
}

type PricedContract = {
  id: string;
  quotaM3: Prisma.Decimal;
  trucksPlanned: number;
  sodeforPrice: Prisma.Decimal;
  ibrahimPrice: Prisma.Decimal;
  transportPrice: Prisma.Decimal;
  cubagePrice: Prisma.Decimal;
  oneInchPrice: Prisma.Decimal;
  feeSodeforR: Prisma.Decimal;
  feeSodeforPlus: Prisma.Decimal;
  feeReforestation: Prisma.Decimal;
};

type ComputedLine = ComputedExpenseDTO & {
  vouchers: { id: string; number: string }[];
  bonuses: ExpenseBonusDTO[];
};

/** Libellés des postes calculés — repris sur les lignes des bons. */
const COMPUTED_LABELS: Record<ComputedExpenseDTO["key"], string> = {
  SODEFOR: "SODEFOR",
  IBRAHIM: "Ibrahim (cubage)",
  TRANSPORT: "Transport",
  CUBAGE: "Sous-cubage",
  ONE_INCH: "1\"",
  FEE_SODEFOR_R: "SODEFOR R",
  FEE_SODEFOR_PLUS: "SODEFOR +",
  FEE_REFORESTATION: "Reboisement",
};

/** Lignes calculées d'un contrat (prix × quantités réalisées), paiements cumulés joints. */
async function computedLines(contract: PricedContract): Promise<ComputedLine[]> {
  const [q, payments, bonuses] = await Promise.all([
    contractQuantities(contract.id),
    prisma.expensePayment.findMany({
      where: { contractId: contract.id, key: { not: null } },
      orderBy: { paidAt: "asc" },
      select: { key: true, amount: true, paidAt: true, voucher: { select: { id: true, seq: true } } },
    }),
    prisma.expenseBonus.findMany({
      where: { contractId: contract.id },
      orderBy: { grantedAt: "asc" },
      select: { id: true, key: true, amount: true, grantedAt: true, note: true },
    }),
  ]);
  const bonusByKey = new Map<string, ExpenseBonusDTO[]>();
  for (const b of bonuses) {
    const list = bonusByKey.get(b.key) ?? [];
    list.push({
      id: b.id,
      amount: Number(b.amount).toFixed(2),
      grantedAt: b.grantedAt.toISOString(),
      note: b.note,
    });
    bonusByKey.set(b.key, list);
  }
  const paidByKey = new Map<
    string,
    { amount: number; paidAt: Date; vouchers: { id: string; number: string }[] }
  >();
  for (const p of payments) {
    if (!p.key) continue;
    const cur = paidByKey.get(p.key) ?? { amount: 0, paidAt: p.paidAt, vouchers: [] };
    cur.amount += Number(p.amount);
    if (p.paidAt > cur.paidAt) cur.paidAt = p.paidAt;
    if (!cur.vouchers.some((v) => v.id === p.voucher.id)) {
      cur.vouchers.push({ id: p.voucher.id, number: voucherNumber(p.voucher.seq) });
    }
    paidByKey.set(p.key, cur);
  }

  const computed: ComputedLine[] = [];
  const line = (
    key: ComputedExpenseDTO["key"],
    quantity: number | null,
    unit: string | null,
    unitPrice: Prisma.Decimal
  ) => {
    const price = Number(unitPrice);
    const p = paidByKey.get(key);
    const granted = bonusByKey.get(key) ?? [];
    if (key.startsWith("FEE_") && price === 0 && !p && granted.length === 0) return;
    const bonus = granted.reduce((s, b) => s + Number(b.amount), 0);
    const amount = (quantity === null ? price : quantity * price) + bonus;
    computed.push({
      key,
      label: COMPUTED_LABELS[key],
      quantity: quantity === null ? null : quantity.toFixed(6),
      unit,
      unitPrice: price.toFixed(2),
      amount: amount.toFixed(2),
      bonus: bonus.toFixed(2),
      priced: price > 0,
      payment: p ? { amount: p.amount.toFixed(2), paidAt: p.paidAt.toISOString() } : null,
      vouchers: p?.vouchers ?? [],
      bonuses: granted,
    });
  };

  const quota = Number(contract.quotaM3);
  line(
    "SODEFOR",
    quota > 0 ? quota : q.brousseM3,
    quota > 0 ? "m³ de quota" : "m³ brousse",
    contract.sodeforPrice
  );
  line("IBRAHIM", q.diaM3, "m³ diamètre", contract.ibrahimPrice);
  line("TRANSPORT", q.trucksEntered, "camions", contract.transportPrice);
  const planned = contract.trucksPlanned > q.trucksEntered;
  line(
    "CUBAGE",
    planned ? contract.trucksPlanned : q.trucksEntered,
    planned ? "camions prévus" : "camions",
    contract.cubagePrice
  );
  line("ONE_INCH", q.oneInchM3, "m³ de 1\"", contract.oneInchPrice);
  line("FEE_SODEFOR_R", null, null, contract.feeSodeforR);
  line("FEE_SODEFOR_PLUS", null, null, contract.feeSodeforPlus);
  line("FEE_REFORESTATION", null, null, contract.feeReforestation);
  return computed;
}

/** Reste à payer (négatif = payé au-delà) ; les centimes d'arrondi ne comptent pas. */
function dueOf(amount: number, paid: number): number {
  const d = amount - paid;
  return Math.abs(d) < 1 ? 0 : d;
}

/** Cumul des règlements d'une dépense ajoutée. */
function sumPayments(payments: { amount: Prisma.Decimal; paidAt: Date }[]) {
  if (payments.length === 0) return null;
  let amount = 0;
  let paidAt = payments[0].paidAt;
  for (const p of payments) {
    amount += Number(p.amount);
    if (p.paidAt > paidAt) paidAt = p.paidAt;
  }
  return { amount, paidAt };
}

/** Quantité lisible (détail de ligne de la page Dépenses). */
function qtyDetail(l: ComputedExpenseDTO): string {
  if (l.quantity === null) return "forfait";
  const n = Number(l.quantity);
  const v =
    l.unit?.startsWith("camions")
      ? n.toLocaleString("fr-FR", { maximumFractionDigits: 0 })
      : n.toLocaleString("fr-FR", { minimumFractionDigits: 3, maximumFractionDigits: 3 });
  const bonus = Number(l.bonus);
  return `${v} ${l.unit}` + (bonus > 0 ? ` · dont bonus ${bonus.toLocaleString("fr-FR")} FCFA` : "");
}

/** Statut sans montant : à payer, payée en partie, payée (avance comprise), rien de dû. */
function itemStatus(amount: number, paid: number): ExpenseItemStatus {
  const due = dueOf(amount, paid);
  if (paid > 0) return due > 0 ? "PARTIAL" : "PAID";
  return due > 0 ? "DUE" : "NONE";
}

export async function expenseRoutes(app: FastifyInstance) {
  app.get<{ Params: { id: string } }>("/contracts/:id/expenses", async (req, reply) => {
    const contractId = req.params.id;
    const contract = await prisma.contract.findUnique({ where: { id: contractId } });
    if (!contract) return reply.code(404).send({ error: "Contrat introuvable" });

    const [lines, extraRaw] = await Promise.all([
      computedLines(contract),
      prisma.contractExpense.findMany({
        where: { contractId },
        orderBy: [{ expenseDate: "desc" }, { createdAt: "desc" }],
        include: { payments: { select: { amount: true, paidAt: true } } },
      }),
    ]);
    const extra = extraRaw.map(({ payments, ...e }) => {
      const p = sumPayments(payments);
      return {
        ...e,
        payment: p ? { amount: p.amount.toFixed(2), paidAt: p.paidAt.toISOString() } : null,
      };
    });

    const computed: ComputedExpenseDTO[] = lines.map(({ vouchers: _v, bonuses: _b, ...l }) => l);
    const computedTotal = computed.reduce((s, l) => s + Number(l.amount), 0);
    const extraTotal = extra.reduce((s, e) => s + Number(e.amount), 0);

    return {
      contractId,
      computed,
      computedTotal: computedTotal.toFixed(2),
      extra,
      extraTotal: extraTotal.toFixed(2),
      total: (computedTotal + extraTotal).toFixed(2),
    };
  });

  // ── Toutes les dépenses, tous contrats (page Dépenses) ──────────────────
  // Postes calculés sans prix omis : rien à payer. Un poste au prix renseigné
  // reste listé même à 0 (rien de réalisé) — on peut y verser une avance —, et
  // un poste payé reste listé si son montant retombe à 0.
  app.get("/expenses", async () => {
    const contracts = await prisma.contract.findMany({
      orderBy: { createdAt: "desc" },
      include: {
        expenses: {
          orderBy: [{ expenseDate: "desc" }, { createdAt: "desc" }],
          include: {
            payments: {
              select: { amount: true, paidAt: true, voucher: { select: { id: true, seq: true } } },
            },
          },
        },
      },
    });
    const perContract = await Promise.all(
      contracts.map(async (c) => {
        const rows: ExpenseRowDTO[] = [];
        for (const l of await computedLines(c)) {
          const amount = Number(l.amount);
          if (amount <= 0 && !l.payment && !l.priced) continue;
          const paid = l.payment ? Number(l.payment.amount) : 0;
          rows.push({
            rowId: `c:${c.id}:${l.key}`,
            kind: "computed",
            contractId: c.id,
            contractCode: c.code,
            contractStatus: c.status,
            key: l.key,
            expenseId: null,
            label: l.label,
            detail: qtyDetail(l),
            basis: { quantity: l.quantity, unit: l.unit, unitPrice: l.unitPrice },
            amount: l.amount,
            date: null,
            paidAt: l.payment?.paidAt ?? null,
            paidAmount: l.payment?.amount ?? null,
            due: dueOf(amount, paid).toFixed(2),
            vouchers: l.vouchers,
            bonuses: l.bonuses,
          });
        }
        for (const e of c.expenses) {
          const amount = Number(e.amount);
          const p = sumPayments(e.payments);
          const vouchers = new Map<string, string>();
          for (const x of e.payments) vouchers.set(x.voucher.id, voucherNumber(x.voucher.seq));
          rows.push({
            rowId: `x:${e.id}`,
            kind: "extra",
            contractId: c.id,
            contractCode: c.code,
            contractStatus: c.status,
            key: null,
            expenseId: e.id,
            label: e.label,
            detail: e.note,
            basis: null,
            amount: amount.toFixed(2),
            date: e.expenseDate.toISOString(),
            paidAt: p?.paidAt.toISOString() ?? null,
            paidAmount: p ? p.amount.toFixed(2) : null,
            due: dueOf(amount, p?.amount ?? 0).toFixed(2),
            vouchers: [...vouchers].map(([id, number]) => ({ id, number })),
            bonuses: [],
          });
        }
        return rows;
      })
    );
    return perContract.flat();
  });

  // ── Dépenses sans montants (compte Visiteur, `depenses.view`) ──────────
  // Mêmes lignes que /expenses, construites par liste blanche : poste,
  // quantité, date, statut. Aucun montant, prix, bonus ni note (texte libre
  // qui peut citer une somme) ne sort d'ici.
  app.get("/expense-items", async () => {
    const contracts = await prisma.contract.findMany({
      orderBy: { createdAt: "desc" },
      include: {
        expenses: {
          orderBy: [{ expenseDate: "desc" }, { createdAt: "desc" }],
          include: { payments: { select: { amount: true, paidAt: true } } },
        },
      },
    });
    const perContract = await Promise.all(
      contracts.map(async (c) => {
        const items: ExpenseItemDTO[] = [];
        const base = { contractId: c.id, contractCode: c.code, contractStatus: c.status };
        for (const l of await computedLines(c)) {
          const amount = Number(l.amount);
          if (amount <= 0 && !l.payment && !l.priced) continue;
          const paid = l.payment ? Number(l.payment.amount) : 0;
          items.push({
            rowId: `c:${c.id}:${l.key}`,
            kind: "computed",
            ...base,
            label: l.label,
            quantity: l.quantity,
            unit: l.unit,
            date: null,
            paidAt: paid > 0 ? (l.payment?.paidAt ?? null) : null,
            status: itemStatus(amount, paid),
          });
        }
        for (const e of c.expenses) {
          const p = sumPayments(e.payments);
          const paid = p?.amount ?? 0;
          items.push({
            rowId: `x:${e.id}`,
            kind: "extra",
            ...base,
            label: e.label,
            quantity: null,
            unit: null,
            date: e.expenseDate.toISOString(),
            paidAt: paid > 0 ? (p?.paidAt.toISOString() ?? null) : null,
            status: itemStatus(Number(e.amount), paid),
          });
        }
        return items;
      })
    );
    return perContract.flat();
  });

  // ── Relevé des comptes (page Comptes) ───────────────────────────────────
  // Chaque ligne de bon telle quelle (jambes signées des reports comprises :
  // la liste des bons, elle, perd la jambe négative) et chaque bonus, du plus
  // ancien au plus récent. Le client y ajoute le dû calculé du jour pour
  // retomber sur le solde de /expenses.
  app.get("/expense-ledger", async () => {
    const [payments, bonuses] = await Promise.all([
      prisma.expensePayment.findMany({
        select: {
          id: true,
          key: true,
          amount: true,
          paidAt: true,
          contractId: true,
          contract: { select: { code: true } },
          expense: { select: { label: true } },
          voucher: {
            select: {
              seq: true,
              method: true,
              reference: true,
              note: true,
              payments: {
                select: { id: true, contractId: true, contract: { select: { code: true } } },
              },
            },
          },
        },
      }),
      prisma.expenseBonus.findMany({
        select: {
          id: true,
          key: true,
          amount: true,
          grantedAt: true,
          note: true,
          contractId: true,
          contract: { select: { code: true } },
        },
      }),
    ]);

    const labelOf = (key: string) => COMPUTED_LABELS[key as ComputedExpenseDTO["key"]] ?? key;
    const events: (AccountEventDTO & { seq: number })[] = [];
    for (const p of payments) {
      const transfer = p.voucher.method === "CREDIT";
      const other = transfer ? p.voucher.payments.find((x) => x.id !== p.id) : undefined;
      events.push({
        id: p.id,
        kind: transfer ? "transfer" : "payment",
        key: (p.key as ComputedExpenseDTO["key"] | null) ?? null,
        label: p.key ? labelOf(p.key) : (p.expense?.label ?? "Dépense"),
        contractId: p.contractId,
        contractCode: p.contract.code,
        date: p.paidAt.toISOString(),
        amount: Number(p.amount).toFixed(2),
        voucherNumber: voucherNumber(p.voucher.seq),
        method: p.voucher.method,
        reference: p.voucher.reference,
        note: p.voucher.note,
        counterpart: other ? { contractId: other.contractId, contractCode: other.contract.code } : null,
        seq: p.voucher.seq,
      });
    }
    for (const b of bonuses) {
      events.push({
        id: b.id,
        kind: "bonus",
        key: b.key as ComputedExpenseDTO["key"],
        label: labelOf(b.key),
        contractId: b.contractId,
        contractCode: b.contract.code,
        date: b.grantedAt.toISOString(),
        amount: Number(b.amount).toFixed(2),
        voucherNumber: null,
        method: null,
        reference: null,
        note: b.note,
        counterpart: null,
        seq: 0,
      });
    }
    events.sort((a, b) => a.date.localeCompare(b.date) || a.seq - b.seq);
    return events.map(({ seq: _s, ...e }): AccountEventDTO => e);
  });

  // ── Bons de paiement ────────────────────────────────────────────────────
  // Un bon = un contrat, plusieurs de ses dépenses réglées d'un coup. Pas de
  // verrou de contrat : on règle souvent les dépenses d'un contrat clôturé.
  app.get<{ Querystring: { contractId?: string } }>("/payment-vouchers", async (req) => {
    const vouchers = await prisma.paymentVoucher.findMany({
      where: req.query.contractId ? { contractId: req.query.contractId } : undefined,
      orderBy: { seq: "desc" },
      include: {
        contract: { select: { code: true } },
        createdBy: { select: { name: true } },
        payments: {
          select: {
            key: true,
            amount: true,
            expense: { select: { label: true } },
            contract: { select: { id: true, code: true } },
          },
        },
      },
    });
    return vouchers.map(
      (v): PaymentVoucherDTO => ({
        id: v.id,
        number: voucherNumber(v.seq),
        contractId: v.contractId,
        contractCode: v.contract.code,
        paidAt: v.paidAt.toISOString(),
        method: v.method,
        reference: v.reference,
        note: v.note,
        total: Number(v.total).toFixed(2),
        createdBy: v.createdBy?.name ?? null,
        createdAt: v.createdAt.toISOString(),
        // Bon CREDIT : la ligne négative (contrat source) devient `creditFrom`.
        lines: v.payments
          .filter((p) => Number(p.amount) >= 0)
          .map((p) => ({
            label: p.key
              ? (COMPUTED_LABELS[p.key as ComputedExpenseDTO["key"]] ?? p.key)
              : (p.expense?.label ?? "Dépense"),
            kind: p.key ? ("computed" as const) : ("extra" as const),
            amount: Number(p.amount).toFixed(2),
          })),
        creditFrom: (() => {
          const neg = v.payments.find((p) => Number(p.amount) < 0);
          return neg ? { contractId: neg.contract.id, contractCode: neg.contract.code } : null;
        })(),
      })
    );
  });

  // Chaque ligne porte le montant réellement payé : moins que le dû (le reste
  // reste à payer, réglé par un bon suivant) ou plus (Ibrahim payé au-delà).
  app.post("/payment-vouchers", async (req, reply) => {
    const parsed = paymentVoucherCreateSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.flatten() });
    }
    const d = parsed.data;
    const contract = await prisma.contract.findUnique({
      where: { id: d.contractId },
      select: { id: true },
    });
    if (!contract) return reply.code(404).send({ error: "Contrat introuvable" });

    const seen = new Set<string>();
    for (const i of d.items) {
      const k = "key" in i ? `c:${i.key}` : `x:${i.expenseId}`;
      if (seen.has(k)) return reply.code(400).send({ error: "Dépense en double dans le bon" });
      seen.add(k);
      if (!(Number(i.amount) > 0)) {
        return reply.code(400).send({ error: "Montant payé requis sur chaque ligne" });
      }
    }

    const expenseIds = d.items.flatMap((i) => ("expenseId" in i ? [i.expenseId] : []));
    if (expenseIds.length > 0) {
      const n = await prisma.contractExpense.count({
        where: { id: { in: expenseIds }, contractId: d.contractId },
      });
      if (n !== expenseIds.length) {
        return reply.code(400).send({ error: "Dépense introuvable sur ce contrat" });
      }
    }

    const total = d.items.reduce((s, i) => s + Number(i.amount), 0);
    const voucher = await prisma.paymentVoucher.create({
      data: {
        contractId: d.contractId,
        paidAt: d.paidAt,
        method: d.method,
        reference: d.reference || null,
        note: d.note || null,
        total: total.toFixed(2),
        createdById: req.user.sub,
        payments: {
          create: d.items.map((i) => ({
            contractId: d.contractId,
            key: "key" in i ? i.key : null,
            expenseId: "expenseId" in i ? i.expenseId : null,
            amount: i.amount,
            paidAt: d.paidAt,
          })),
        },
      },
    });
    return reply.code(201).send({ id: voucher.id, number: voucherNumber(voucher.seq) });
  });

  // Report d'un trop-payé : le compte (poste) « nous doit » sur le contrat
  // source, « on lui doit » sur la cible. Un bon CREDIT sur la cible, avec une
  // ligne négative sur la source : les deux soldes bougent, rien n'est perdu.
  app.post("/expense-transfers", async (req, reply) => {
    const parsed = expenseTransferSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.flatten() });
    }
    const d = parsed.data;
    const amount = Number(d.amount);
    if (!(amount > 0)) return reply.code(400).send({ error: "Montant requis" });

    const [from, to] = await Promise.all([
      prisma.contract.findUnique({ where: { id: d.fromContractId } }),
      prisma.contract.findUnique({ where: { id: d.toContractId }, select: { id: true } }),
    ]);
    if (!from || !to) return reply.code(404).send({ error: "Contrat introuvable" });

    const line = (await computedLines(from)).find((l) => l.key === d.key)!;
    const credit = -dueOf(Number(line.amount), Number(line.payment?.amount ?? 0));
    if (credit < amount) {
      return reply.code(409).send({
        error: `${line.label} : ${from.code} n'a que ${credit.toFixed(0)} FCFA d'avance`,
      });
    }

    const voucher = await prisma.paymentVoucher.create({
      data: {
        contractId: d.toContractId,
        paidAt: d.transferredAt,
        method: "CREDIT",
        reference: null,
        note: d.note || null,
        total: amount.toFixed(2),
        createdById: req.user.sub,
        payments: {
          create: [
            {
              contractId: d.fromContractId,
              key: d.key,
              amount: (-amount).toFixed(2),
              paidAt: d.transferredAt,
            },
            { contractId: d.toContractId, key: d.key, amount: amount.toFixed(2), paidAt: d.transferredAt },
          ],
        },
      },
    });
    return reply.code(201).send({ id: voucher.id, number: voucherNumber(voucher.seq) });
  });

  // Bonus sur un poste calculé : s'ajoute au dû du poste sur ce contrat. Pas de
  // verrou de contrat, comme les bons : on solde souvent un contrat clôturé.
  app.post("/expense-bonuses", async (req, reply) => {
    const parsed = expenseBonusCreateSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.flatten() });
    }
    const d = parsed.data;
    if (!(Number(d.amount) > 0)) return reply.code(400).send({ error: "Montant du bonus requis" });
    const contract = await prisma.contract.findUnique({
      where: { id: d.contractId },
      select: { id: true },
    });
    if (!contract) return reply.code(404).send({ error: "Contrat introuvable" });
    const bonus = await prisma.expenseBonus.create({
      data: {
        contractId: d.contractId,
        key: d.key,
        amount: d.amount,
        grantedAt: d.grantedAt,
        note: d.note || null,
        createdById: req.user.sub,
      },
    });
    return reply.code(201).send({ id: bonus.id });
  });

  // Retirer un bonus : le dû du poste redescend ; ce qui a été payé reste payé
  // (et repasse en avance si le dû ne le couvre plus).
  app.delete<{ Params: { id: string } }>("/expense-bonuses/:id", async (req, reply) => {
    const b = await prisma.expenseBonus.findUnique({ where: { id: req.params.id } });
    if (!b) return reply.code(404).send({ error: "Bonus introuvable" });
    await prisma.expenseBonus.delete({ where: { id: b.id } });
    return reply.code(204).send();
  });

  // Annuler un bon : ses lignes partent en cascade, les dépenses retrouvent
  // leur reste à payer d'avant.
  app.delete<{ Params: { id: string } }>("/payment-vouchers/:id", async (req, reply) => {
    const v = await prisma.paymentVoucher.findUnique({ where: { id: req.params.id } });
    if (!v) return reply.code(404).send({ error: "Bon introuvable" });
    await prisma.paymentVoucher.delete({ where: { id: v.id } });
    return reply.code(204).send();
  });

  app.post("/contract-expenses", async (req, reply) => {
    const parsed = contractExpenseCreateSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.flatten() });
    }
    const d = parsed.data;
    if (!(await ensureContractOpen(reply, d.contractId))) return;
    const e = await prisma.contractExpense.create({ data: d });
    return reply.code(201).send({ ...e, payment: null });
  });

  app.delete<{ Params: { id: string } }>("/contract-expenses/:id", async (req, reply) => {
    const e = await prisma.contractExpense.findUnique({
      where: { id: req.params.id },
      select: { contractId: true, _count: { select: { payments: true } } },
    });
    if (!e) return reply.code(404).send({ error: "Dépense introuvable" });
    if (e._count.payments > 0) {
      return reply
        .code(409)
        .send({ error: "Dépense payée : annuler d'abord son bon de paiement (page Dépenses)" });
    }
    if (!(await ensureContractOpen(reply, e.contractId))) return;
    await prisma.contractExpense.delete({ where: { id: req.params.id } });
    return reply.code(204).send();
  });
}
