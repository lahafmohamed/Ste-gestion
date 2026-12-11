import { useQueries, useQuery } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router-dom";
import {
  measurementTotalM3,
  truckSawnProgress,
  type TruckDTO,
  type TruckSawnProgress,
} from "@ste/shared";
import { PageHeader } from "../components/Layout";
import Badge from "../components/ui/Badge";
import { cardCls } from "../components/ui/Card";
import { EmptyState, QueryError } from "../components/ui/Feedback";
import { SkeletonCard } from "../components/ui/Skeleton";
import { TableWrap } from "../components/ui/Table";
import { contractsApi, productionApi, trucksApi } from "../lib/api";
import { fmtInt, fmtM3, fmtNum } from "../lib/format";
import { diaOf, girthOf, truckLabel } from "../lib/trucks";

// Packing list regroupée : plusieurs B/L cochés sur la page Débitage, lus sur
// une seule page. Chaque B/L montre la liste la plus avancée qu'il a : les
// billons (girth) s'il est billonné, sinon les billes de l'étalage Ø, sinon la
// spécification SODEFOR, sinon le seul déclaré du bordereau.

type Row = { no: string; length: string; size: string; m3: number; sawn?: boolean };
type Sheet = {
  kind: "girth" | "dia" | "sodefor" | "declared";
  unit: string; // « billons » / « billes »
  lengthLabel: string;
  sizeLabel: string;
  rows: Row[];
  m3: number;
  count: number;
};

function sheetOf(t: TruckDTO, p: TruckSawnProgress): Sheet {
  const g = girthOf(t);
  if (g && g.logs.length > 0) {
    const left = new Set(p.remaining.map((l) => l.id));
    return {
      kind: "girth",
      unit: "billons",
      lengthLabel: "L (m)",
      sizeLabel: "Circ (cm)",
      rows: g.logs.map((l) => ({
        no: l.externalId ?? String(l.position),
        length: fmtNum(l.lengthM ?? 0),
        size: fmtNum(l.circumferenceCm ?? 0),
        m3: Number(l.volumeM3),
        sawn: p.started && !left.has(l.id),
      })),
      m3: measurementTotalM3(g),
      count: g.logs.length,
    };
  }
  const d = diaOf(t);
  if (d && d.logs.length > 0) {
    return {
      kind: "dia",
      unit: "billes",
      lengthLabel: "L (ft)",
      sizeLabel: "Ø (in)",
      rows: d.logs.map((l) => ({
        no: l.externalId ?? String(l.position),
        length: fmtNum(l.lengthFt ?? 0),
        size: fmtNum(l.diameterIn ?? 0),
        m3: Number(l.volumeM3),
      })),
      m3: measurementTotalM3(d),
      count: d.logs.length,
    };
  }
  if (t.packingLogs.length > 0) {
    const rows = t.packingLogs.map((l) => ({
      no: l.billNo ?? String(l.position),
      length: l.lengthM != null ? fmtNum(l.lengthM) : "—",
      size: l.diaMeanCm != null ? fmtNum(l.diaMeanCm) : "—",
      m3: Number(l.volumeM3),
    }));
    return {
      kind: "sodefor",
      unit: "billes",
      lengthLabel: "L (m)",
      sizeLabel: "Ø moyen (cm)",
      rows,
      m3: rows.reduce((s, r) => s + r.m3, 0),
      count: rows.length,
    };
  }
  return {
    kind: "declared",
    unit: "billes",
    lengthLabel: "",
    sizeLabel: "",
    rows: [],
    m3: Number(t.declaredFieldM3 ?? 0),
    count: t.declaredLogCount ?? 0,
  };
}

const SOURCE_LABEL: Record<Sheet["kind"], string> = {
  girth: "Billonnage (girth)",
  dia: "Étalage Ø",
  sodefor: "Spécification SODEFOR",
  declared: "Pas encore étalé — déclaré au bordereau",
};

export default function PackingListPage() {
  const [params] = useSearchParams();
  const ids = (params.get("ids") ?? "").split(",").filter(Boolean);

  // Seulement les B/L choisis : la liste complète des camions pèse > 10 Mo.
  // Chaque camion avec ses sessions, pour marquer les billons déjà sciés.
  const perTruck = useQueries({
    queries: ids.map((id) => ({
      queryKey: ["trucks", "packing", id],
      queryFn: async () => {
        const [t, runs] = await Promise.all([
          trucksApi.get(id),
          productionApi.list({ truckId: id }),
        ]);
        return { t, runs };
      },
    })),
  });
  const loading = perTruck.some((q) => q.isLoading);
  const failed = perTruck.find((q) => q.isError);
  const contracts = useQuery({ queryKey: ["contracts"], queryFn: contractsApi.list });
  const codeByContract = new Map((contracts.data ?? []).map((c) => [c.id, c.code]));

  // Ordre du choix conservé (l'ordre où l'on a coché).
  const sheets = perTruck
    .map((q) => q.data)
    .filter((d): d is { t: TruckDTO; runs: Awaited<ReturnType<typeof productionApi.list>> } => !!d)
    .map(({ t, runs }) => ({ t, s: sheetOf(t, truckSawnProgress(t, runs)) }));
  const totalM3 = sheets.reduce((a, x) => a + x.s.m3, 0);
  // Billons (girth) et billes (étalage, bordereau) ne s'additionnent pas.
  const billons = sheets.filter((x) => x.s.unit === "billons").reduce((a, x) => a + x.s.count, 0);
  const billes = sheets.filter((x) => x.s.unit === "billes").reduce((a, x) => a + x.s.count, 0);
  const totalCount = [
    billons > 0 ? `${fmtInt(billons)} billons` : null,
    billes > 0 ? `${fmtInt(billes)} billes` : null,
  ]
    .filter(Boolean)
    .join(" + ");

  return (
    <>
      <PageHeader
        title="Packing list"
        subtitle={`${ids.length} B/L regroupés sur une page.`}
        right={
          <Link to="/debitage" className="text-sm font-medium text-accent-700 hover:underline">
            Retour au débitage
          </Link>
        }
      />
      <div className="mx-auto max-w-page-wide px-4 py-6 short:py-3">
        {loading && <SkeletonCard lines={6} />}
        {failed && (
          <QueryError error={failed.error} onRetry={() => failed.refetch()}>
            Impossible de charger un des camions
          </QueryError>
        )}
        {ids.length === 0 && (
          <EmptyState>
            Aucun B/L choisi. Cochez des camions sur la page Débitage puis « Voir la packing list ».
          </EmptyState>
        )}

        {sheets.length > 0 && (
          <>
            {/* Récap : une ligne par B/L, puis le total du lot. */}
            <div className={`${cardCls} p-3`}>
              <TableWrap>
                <table className="w-full min-w-[520px] text-sm">
                  <thead>
                    <tr className="text-left text-xs text-brand-500">
                      <th className="py-1 font-normal">B/L</th>
                      <th className="py-1 font-normal">Camion</th>
                      <th className="py-1 font-normal">Contrat</th>
                      <th className="py-1 font-normal">Liste</th>
                      <th className="py-1 pr-4 text-right font-normal">Pièces</th>
                      <th className="py-1 text-right font-normal">m³</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sheets.map(({ t, s }) => (
                      <tr key={t.id} className="border-t border-brand-100">
                        <td className="py-1.5 font-medium text-brand-900">
                          <a href={`#bl-${t.id}`} className="hover:underline">
                            {t.deliveryNote ?? "—"}
                          </a>
                        </td>
                        <td className="py-1.5">{t.registration}</td>
                        <td className="py-1.5">{codeByContract.get(t.contractId) ?? ""}</td>
                        <td className="py-1.5 text-brand-600">{SOURCE_LABEL[s.kind]}</td>
                        <td className="py-1.5 pr-4 text-right tabular-nums">
                          {fmtInt(s.count)} {s.unit}
                        </td>
                        <td className="py-1.5 text-right tabular-nums">{fmtM3(s.m3)}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="border-t border-brand-200 font-semibold">
                      <td colSpan={4} className="py-1.5">
                        Total {sheets.length} B/L
                      </td>
                      <td className="py-1.5 pr-4 text-right tabular-nums">{totalCount}</td>
                      <td className="py-1.5 text-right tabular-nums">{fmtM3(totalM3)}</td>
                    </tr>
                  </tfoot>
                </table>
              </TableWrap>
            </div>

            {/* Détail ligne à ligne, B/L après B/L. */}
            <div className="mt-4 space-y-4">
              {sheets.map(({ t, s }) => (
                <section key={t.id} id={`bl-${t.id}`} className={`${cardCls} scroll-mt-24 p-3`}>
                  <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 px-1">
                    <h2 className="font-semibold text-brand-900">
                      <Link to={`/trucks/${t.id}`} className="hover:underline">
                        {truckLabel(t)}
                      </Link>
                      <span className="ml-2 text-sm font-normal text-brand-600">
                        {[
                          t.deliveryNote ? t.registration : null,
                          codeByContract.get(t.contractId),
                          `arrivé le ${new Date(t.arrivedAt).toLocaleDateString("fr-FR")}`,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                    </h2>
                    <Badge tone={s.kind === "declared" ? "amber" : "brand"}>
                      {SOURCE_LABEL[s.kind]}
                    </Badge>
                  </div>
                  {s.kind === "declared" ? (
                    <p className="px-1 text-sm text-brand-700">
                      {s.count > 0 || s.m3 > 0
                        ? `${fmtInt(s.count)} billes · ${fmtM3(s.m3)} déclarés.`
                        : "Rien de déclaré au bordereau."}
                    </p>
                  ) : (
                    <TableWrap>
                      <table className="w-full min-w-[420px] text-sm">
                        <thead>
                          <tr className="text-left text-xs text-brand-500">
                            <th className="py-1 font-normal">N°</th>
                            <th className="py-1 pr-4 text-right font-normal">{s.lengthLabel}</th>
                            <th className="py-1 pr-4 text-right font-normal">{s.sizeLabel}</th>
                            <th className="py-1 text-right font-normal">m³</th>
                            {s.kind === "girth" && (
                              <th className="py-1 pl-4 font-normal">Sciage</th>
                            )}
                          </tr>
                        </thead>
                        <tbody>
                          {s.rows.map((r, i) => (
                            <tr key={i} className="border-t border-brand-100">
                              <td className="py-1">{r.no}</td>
                              <td className="py-1 pr-4 text-right tabular-nums">{r.length}</td>
                              <td className="py-1 pr-4 text-right tabular-nums">{r.size}</td>
                              <td className="py-1 text-right tabular-nums">{fmtNum(r.m3)}</td>
                              {s.kind === "girth" && (
                                <td className={`py-1 pl-4 ${r.sawn ? "text-parc-700" : "text-brand-600"}`}>
                                  {r.sawn ? "Scié" : "À scier"}
                                </td>
                              )}
                            </tr>
                          ))}
                        </tbody>
                        <tfoot>
                          <tr className="border-t border-brand-200 font-semibold">
                            <td colSpan={3} className="py-1.5">
                              Total {fmtInt(s.count)} {s.unit}
                            </td>
                            <td className="py-1.5 text-right tabular-nums">{fmtM3(s.m3)}</td>
                            {s.kind === "girth" && <td />}
                          </tr>
                        </tfoot>
                      </table>
                    </TableWrap>
                  )}
                </section>
              ))}
            </div>
          </>
        )}
      </div>
    </>
  );
}
