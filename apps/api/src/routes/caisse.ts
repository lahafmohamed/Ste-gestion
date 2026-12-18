import type { FastifyInstance, FastifyReply } from "fastify";
import {
  cashMovementCreateSchema,
  isMonthKey,
  type CaisseDTO,
  type CashMovementDTO,
  type Permission,
} from "@ste/shared";
import { prisma } from "../prisma.js";
import { userHas } from "../permissions.js";

// ── Caisse de la menuiserie ─────────────────────────────────────────────
// Le bureau approvisionne la caisse de l'atelier (IN), chaque dépense de
// l'atelier en sort (OUT). Le solde n'est stocké nulle part : Σ IN − Σ OUT,
// recalculé à chaque lecture — supprimer un mouvement rétablit donc le solde.
//
// Découvert (décidé le 2026-12-18) : une dépense qui dépasse le solde est
// ACCEPTÉE. Elle a eu lieu (le menuisier a avancé l'argent, ou le bureau n'a
// pas encore saisi l'approvisionnement) : la refuser ferait mentir la caisse.
// Le solde passe en négatif, l'écran le signale.
//
// Droits : `caisse.view` pour lire, `caisse.edit` pour saisir ou supprimer une
// dépense de l'atelier (table des règles). Un approvisionnement est de
// l'argent du bureau : il demande en plus `finances.edit`, vérifié ici car le
// type est dans le corps (création) ou en base (suppression).

/** Montants additionnés en centimes entiers : pas de dérive de flottants. */
function cents(v: { toString(): string }): number {
  return Math.round(Number(v.toString()) * 100);
}
function fromCents(c: number): string {
  return (c / 100).toFixed(2);
}

function monthKey(d: Date): string {
  return d.toISOString().slice(0, 7);
}

async function deny(reply: FastifyReply, userId: string, permission: Permission) {
  if (await userHas(userId, permission)) return false;
  await reply.code(403).send({
    error: "Approvisionner la caisse est réservé au bureau (Finances)",
    permission,
  });
  return true;
}

export async function caisseRoutes(app: FastifyInstance) {
  // Solde, totaux de la période et mouvements. Le solde courant porte sur
  // toute la caisse, quel que soit le mois affiché ; chaque mouvement porte le
  // solde cumulé après lui (colonne « Solde » de la liste).
  app.get<{ Querystring: { month?: string } }>("/caisse", async (req, reply) => {
    const month = req.query.month || null;
    if (month !== null && !isMonthKey(month)) {
      return reply.code(400).send({ error: "Mois invalide (AAAA-MM attendu)" });
    }
    const all = await prisma.menuiserieCashMovement.findMany({
      orderBy: [{ movedAt: "asc" }, { createdAt: "asc" }],
      include: { createdBy: { select: { name: true } } },
    });

    let balance = 0;
    let opening = 0;
    let totalIn = 0;
    let totalOut = 0;
    const months = new Set<string>();
    const movements: CashMovementDTO[] = [];
    for (const m of all) {
      const c = cents(m.amount);
      const key = monthKey(m.movedAt);
      months.add(key);
      balance += m.kind === "IN" ? c : -c;
      if (month !== null && key < month) opening = balance;
      if (month !== null && key !== month) continue;
      if (m.kind === "IN") totalIn += c;
      else totalOut += c;
      movements.push({
        id: m.id,
        kind: m.kind,
        label: m.label,
        amount: fromCents(c),
        note: m.note,
        movedAt: m.movedAt.toISOString(),
        method: m.method,
        balanceAfter: fromCents(balance),
        createdBy: m.createdBy?.name ?? null,
        createdAt: m.createdAt.toISOString(),
      });
    }

    const dto: CaisseDTO = {
      month,
      months: [...months].sort().reverse(),
      balance: fromCents(balance),
      opening: fromCents(opening),
      totalIn: fromCents(totalIn),
      totalOut: fromCents(totalOut),
      movements: movements.reverse(),
    };
    return dto;
  });

  app.post("/caisse/movements", async (req, reply) => {
    const parsed = cashMovementCreateSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.flatten() });
    }
    const d = parsed.data;
    if (d.kind === "IN" && (await deny(reply, req.user.sub, "finances.edit"))) return;
    // Pas de contrôle de solde : voir « Découvert » en tête de fichier.
    const m = await prisma.menuiserieCashMovement.create({
      data: {
        kind: d.kind,
        amount: d.amount,
        label: d.label || "Approvisionnement du bureau",
        note: d.note || null,
        movedAt: d.movedAt,
        method: d.kind === "IN" ? (d.method ?? "CASH") : null,
        createdById: req.user.sub,
      },
    });
    return reply.code(201).send({ id: m.id });
  });

  // Supprimer un mouvement : le solde se recalcule sans lui.
  app.delete<{ Params: { id: string } }>("/caisse/movements/:id", async (req, reply) => {
    const m = await prisma.menuiserieCashMovement.findUnique({
      where: { id: req.params.id },
      select: { id: true, kind: true },
    });
    if (!m) return reply.code(404).send({ error: "Mouvement introuvable" });
    if (m.kind === "IN" && (await deny(reply, req.user.sub, "finances.edit"))) return;
    await prisma.menuiserieCashMovement.delete({ where: { id: m.id } });
    return reply.code(204).send();
  });
}
