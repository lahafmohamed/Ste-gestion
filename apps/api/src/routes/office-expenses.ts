import type { FastifyInstance } from "fastify";
import {
  isMonthKey,
  officeExpenseCreateSchema,
  type OfficeExpenseDTO,
  type OfficeExpensesDTO,
} from "@ste/shared";
import { prisma } from "../prisma.js";

// ── Dépenses du bureau, hors contrat ────────────────────────────────────
// Frais généraux qu'aucun contrat ne porte (carburant, loyer, fournitures…).
// Réglées à la saisie : ni bon de paiement, ni reste à payer. Des montants en
// FCFA : lecture `finances.view`, écriture `finances.edit` (table des règles)
// — le Visiteur (`depenses.view`) n'y a pas accès.

export async function officeExpenseRoutes(app: FastifyInstance) {
  app.get<{ Querystring: { month?: string } }>("/office-expenses", async (req, reply) => {
    const month = req.query.month || null;
    if (month !== null && !isMonthKey(month)) {
      return reply.code(400).send({ error: "Mois invalide (AAAA-MM attendu)" });
    }
    const all = await prisma.officeExpense.findMany({
      orderBy: [{ expenseDate: "desc" }, { createdAt: "desc" }],
      include: { createdBy: { select: { name: true } } },
    });

    const months = new Set<string>();
    const expenses: OfficeExpenseDTO[] = [];
    let total = 0; // centimes entiers
    for (const e of all) {
      const key = e.expenseDate.toISOString().slice(0, 7);
      months.add(key);
      if (month !== null && key !== month) continue;
      const c = Math.round(Number(e.amount) * 100);
      total += c;
      expenses.push({
        id: e.id,
        label: e.label,
        category: e.category,
        amount: (c / 100).toFixed(2),
        note: e.note,
        expenseDate: e.expenseDate.toISOString(),
        method: e.method,
        reference: e.reference,
        createdBy: e.createdBy?.name ?? null,
        createdAt: e.createdAt.toISOString(),
      });
    }

    const dto: OfficeExpensesDTO = {
      month,
      months: [...months].sort().reverse(),
      total: (total / 100).toFixed(2),
      expenses,
    };
    return dto;
  });

  app.post("/office-expenses", async (req, reply) => {
    const parsed = officeExpenseCreateSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.flatten() });
    }
    const d = parsed.data;
    const e = await prisma.officeExpense.create({
      data: {
        label: d.label,
        category: d.category || null,
        amount: d.amount,
        note: d.note || null,
        expenseDate: d.expenseDate,
        method: d.method,
        reference: d.reference || null,
        createdById: req.user.sub,
      },
    });
    return reply.code(201).send({ id: e.id });
  });

  app.delete<{ Params: { id: string } }>("/office-expenses/:id", async (req, reply) => {
    const e = await prisma.officeExpense.findUnique({
      where: { id: req.params.id },
      select: { id: true },
    });
    if (!e) return reply.code(404).send({ error: "Dépense introuvable" });
    await prisma.officeExpense.delete({ where: { id: e.id } });
    return reply.code(204).send();
  });
}
