import type { FastifyInstance, FastifyReply } from "fastify";
import { Prisma } from "@prisma/client";
import {
  FJ_PRODUCT_CODES,
  fingerJointLedger,
  fingerJointMovementCreateSchema,
  fjDayKey,
  isFjMonth,
  type FingerJointKind,
  type FingerJointMonthDTO,
  type FingerJointMovementDTO,
  type Permission,
} from "@ste/shared";
import { prisma } from "../prisma.js";
import { userHas } from "../permissions.js";
import { fingerJointWorkbook, fjMonthTitle } from "../fingerjoint-excel.js";

// Finger joint : panneaux et portes aboutés, stock à part des avivés. Les
// saisies sont peu nombreuses (une journée, de temps en temps une sortie) : le
// mois se calcule en rejouant tout l'historique (fingerJointLedger,
// packages/shared).

const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

const include = {
  lines: true,
  user: { select: { name: true } },
};
type MovementRow = Prisma.FingerJointMovementGetPayload<{ include: typeof include }>;

/** Lignes dans l'ordre du catalogue (panneaux, puis portes de la plus large). */
const catalogOrder = (code: string) => {
  const i = FJ_PRODUCT_CODES.indexOf(code);
  return i === -1 ? FJ_PRODUCT_CODES.length : i;
};

function serialize(m: MovementRow): FingerJointMovementDTO {
  return {
    id: m.id,
    kind: m.kind,
    movedAt: m.movedAt.toISOString(),
    reference: m.reference,
    note: m.note,
    sourceFile: m.sourceFile,
    createdAt: m.createdAt.toISOString(),
    createdBy: m.user?.name ?? null,
    lines: m.lines
      .map((l) => ({ product: l.product, count: l.count, sanded: l.sanded }))
      .sort((a, b) => catalogOrder(a.product) - catalogOrder(b.product)),
  };
}

/** Inventaire = remise à zéro : « Modifier » ; journée et sortie = « Saisir ». */
function permissionFor(kind: FingerJointKind, action: "write" | "delete"): Permission {
  if (kind === "INVENTAIRE") return "fingerjoint.edit";
  return action === "write" ? "fingerjoint.create" : "fingerjoint.delete";
}

async function deny(reply: FastifyReply, userId: string, permission: Permission) {
  if (await userHas(userId, permission)) return false;
  await reply.code(403).send({ error: "Permission insuffisante pour cette action", permission });
  return true;
}

function currentMonth() {
  return new Date().toISOString().slice(0, 7);
}

async function monthReport(month: string): Promise<FingerJointMonthDTO> {
  const all = await prisma.fingerJointMovement.findMany({
    orderBy: [{ movedAt: "asc" }, { createdAt: "asc" }],
    include,
  });
  const months = [...new Set(all.map((m) => fjDayKey(m.movedAt).slice(0, 7)))].sort();
  return {
    month,
    months,
    ...fingerJointLedger(all, month),
    movements: all
      .filter((m) => fjDayKey(m.movedAt).slice(0, 7) === month)
      .reverse()
      .map(serialize),
  };
}

type MonthQ = { Querystring: { month?: string } };

function readMonth(q: { month?: string }, reply: FastifyReply): string | null {
  const month = q.month ?? currentMonth();
  if (!isFjMonth(month)) {
    void reply.code(400).send({ error: "Mois attendu au format AAAA-MM" });
    return null;
  }
  return month;
}

export async function fingerJointRoutes(app: FastifyInstance) {
  // Récap et journal du mois (défaut : mois en cours).
  app.get<MonthQ>("/finger-joint", async (req, reply) => {
    const month = readMonth(req.query, reply);
    if (!month) return;
    return monthReport(month);
  });

  app.post("/finger-joint/movements", async (req, reply) => {
    const parsed = fingerJointMovementCreateSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.flatten() });
    const d = parsed.data;
    if (await deny(reply, req.user.sub, permissionFor(d.kind, "write"))) return;
    if (fjDayKey(d.movedAt) > fjDayKey(new Date())) {
      return reply.code(400).send({ error: "Date dans le futur" });
    }

    const m = await prisma.fingerJointMovement.create({
      data: {
        kind: d.kind,
        movedAt: d.movedAt,
        reference: d.reference || null,
        note: d.note || null,
        userId: req.user.sub,
        lines: {
          create: d.lines
            // Une sortie ne ponce rien ; un format sans rien n'est pas gardé,
            // sauf à l'inventaire (un zéro compté est une information).
            .map((l) => ({
              product: l.product,
              count: l.count,
              sanded: d.kind === "SORTIE" ? 0 : (l.sanded ?? 0),
            }))
            .filter((l) => d.kind === "INVENTAIRE" || l.count > 0 || l.sanded > 0),
        },
      },
      include,
    });
    return reply.code(201).send(serialize(m));
  });

  app.delete<{ Params: { id: string } }>("/finger-joint/movements/:id", async (req, reply) => {
    const m = await prisma.fingerJointMovement.findUnique({
      where: { id: req.params.id },
      select: { id: true, kind: true },
    });
    if (!m) return reply.code(404).send({ error: "Saisie introuvable" });
    if (await deny(reply, req.user.sub, permissionFor(m.kind, "delete"))) return;
    try {
      await prisma.fingerJointMovement.delete({ where: { id: m.id } });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2025") {
        return reply.code(404).send({ error: "Saisie introuvable" });
      }
      throw e;
    }
    return reply.code(204).send();
  });

  // Classeur au format du client (RECAP + feuille du mois). Le chemin ne
  // finit pas en /export.xlsx : cette règle-là est celle des contrats.
  app.get<MonthQ>("/finger-joint/recap.xlsx", async (req, reply) => {
    const month = readMonth(req.query, reply);
    if (!month) return;
    const wb = fingerJointWorkbook(await monthReport(month));
    const buf = await wb.xlsx.writeBuffer();
    const name = `Finger joint production ${fjMonthTitle(month)}.xlsx`;
    return reply
      .type(XLSX_MIME)
      .header("Content-Disposition", `attachment; filename="${name.replace(/[^\w.-]+/g, "-")}"`)
      .send(Buffer.from(buf));
  });
}
