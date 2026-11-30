import type { FastifyInstance } from "fastify";
import type { ParcOverviewDTO, ParcQueueTruckDTO } from "@ste/shared";
import { prisma } from "../prisma.js";
import { parcStock } from "../stock.js";

const DAY_MS = 86_400_000;

export async function dashboardRoutes(app: FastifyInstance) {
  // Où en sont les camions du parc, tous contrats confondus. Requêtes légères
  // (pas de billes) : la liste /trucks, elle, embarque chaque relevé ligne par
  // ligne — trop lourd pour l'écran d'accueil.
  app.get("/dashboard/parc", async (): Promise<ParcOverviewDTO> => {
    // Jour et mois civils à l'heure du serveur (Abidjan = UTC, comme le VPS).
    const now = new Date();
    const dayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const since30d = new Date(dayStart.getTime() - 29 * DAY_MS);

    const [trucks, measurements, parc, sawnMonth, sawnRunsMonth] = await Promise.all([
      prisma.truck.findMany({
        orderBy: { arrivedAt: "asc" },
        select: {
          id: true,
          contractId: true,
          registration: true,
          deliveryNote: true,
          arrivedAt: true,
          declaredLogCount: true,
          declaredFieldM3: true,
          contract: { select: { code: true, status: true } },
          _count: { select: { productionRuns: true } },
        },
      }),
      prisma.logMeasurement.findMany({
        where: { context: { in: ["YARD_DIAMETER", "YARD_GIRTH"] } },
        select: { truckId: true, context: true, measuredAt: true },
      }),
      parcStock(),
      prisma.sawnLine.aggregate({
        where: { run: { producedAt: { gte: monthStart } } },
        _sum: { volumeM3: true },
      }),
      prisma.productionRun.count({ where: { producedAt: { gte: monthStart } } }),
    ]);

    // Premier relevé de chaque camion, par contexte : le cubage date du
    // premier passage, pas d'une correction ultérieure.
    const firstDia = new Map<string, Date>();
    const hasGirth = new Set<string>();
    for (const m of measurements) {
      if (m.context === "YARD_GIRTH") {
        hasGirth.add(m.truckId);
        continue;
      }
      const prev = firstDia.get(m.truckId);
      if (!prev || m.measuredAt < prev) firstDia.set(m.truckId, m.measuredAt);
    }

    // Même règle que la file de l'étalage (parcStage côté web) : billonné =
    // terminé pour le parc ; sinon étalé = à billonner ; sinon à étaler.
    // Écartés : le camion déjà passé à la scie sans relevé (sessions
    // historiques « camion entier »), et ceux d'un contrat clôturé — l'API y
    // refuse tout relevé, ils resteraient « à étaler » pour toujours.
    const queue: ParcQueueTruckDTO[] = [];
    let toSpread = 0;
    let toBuck = 0;
    for (const t of trucks) {
      if (hasGirth.has(t.id)) continue;
      if (t._count.productionRuns > 0) continue;
      if (t.contract.status !== "OPEN") continue;
      const spread = firstDia.has(t.id);
      if (spread) toBuck += 1;
      else toSpread += 1;
      queue.push({
        truckId: t.id,
        contractId: t.contractId,
        contractCode: t.contract.code,
        registration: t.registration,
        deliveryNote: t.deliveryNote,
        arrivedAt: t.arrivedAt.toISOString(),
        declaredLogCount: t.declaredLogCount,
        declaredFieldM3: t.declaredFieldM3 != null ? t.declaredFieldM3.toString() : null,
        stage: spread ? "A_BILLONNER" : "A_ETALER",
      });
    }

    const countSince = (dates: Iterable<Date>, from: Date) => {
      let n = 0;
      for (const d of dates) if (d >= from) n += 1;
      return n;
    };
    const arrivals = trucks.map((t) => t.arrivedAt);

    // À scier : les camions qui ont encore des billons au parc — le stock
    // général, quel que soit le contrat (le débitage ne choisit pas de contrat).
    const toSaw = parc.rows.length;
    return {
      trucksOnParc: toSpread + toBuck + toSaw,
      toSpread,
      toBuck,
      toSaw,
      parcM3: parc.totalM3.toFixed(6),
      parcBillons: parc.rows.reduce((s, r) => s + r.billonCount, 0),
      parcGte85M3: parc.rows.reduce((s, r) => s + Number(r.girthGte85M3), 0).toFixed(6),
      parcLt85M3: parc.rows.reduce((s, r) => s + Number(r.girthLt85M3), 0).toFixed(6),
      parcOldestArrivedAt: parc.rows.reduce<string | null>(
        (min, r) => (min === null || r.arrivedAt < min ? r.arrivedAt : min),
        null
      ),
      queue,
      flow: {
        receivedToday: countSince(arrivals, dayStart),
        receivedMonth: countSince(arrivals, monthStart),
        received30d: countSince(arrivals, since30d),
        spreadMonth: countSince(firstDia.values(), monthStart),
        sawnRunsMonth,
        sawnM3Month: Number(sawnMonth._sum.volumeM3 ?? 0).toFixed(6),
      },
    };
  });
}
