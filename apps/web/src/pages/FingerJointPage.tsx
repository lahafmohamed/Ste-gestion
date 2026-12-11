import { Fragment, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import {
  FJ_FAMILY_LABELS,
  FJ_KIND_LABELS,
  FJ_PRODUCTS,
  fjDimsLabel,
  fjM3,
  fjProduct,
  fjProductLabel,
  fjSum,
  fjUsedProducts,
  type FingerJointDayDTO,
  type FingerJointKind,
  type FingerJointMonthDTO,
  type FingerJointMovementDTO,
  type FjBy,
  type FjFamily,
} from "@ste/shared";
import { PageHeader } from "../components/Layout";
import Badge from "../components/ui/Badge";
import Button from "../components/ui/Button";
import Card, { Kpi, KpiStrip, SectionHeading } from "../components/ui/Card";
import Chip from "../components/ui/Chip";
import ConfirmDialog from "../components/ui/ConfirmDialog";
import DateField from "../components/ui/DateField";
import { EmptyState, FormError, Notice, QueryError } from "../components/ui/Feedback";
import Input, { Field, inputErrorCls } from "../components/ui/Input";
import { SkeletonCard } from "../components/ui/Skeleton";
import { TableWrap } from "../components/ui/Table";
import { IconArrowLeft, IconArrowRight, IconPlus } from "../components/icons";
import { downloadFile, fingerJointApi } from "../lib/api";
import { useCan } from "../lib/auth";
import { fmtDec3, fmtInt, fmtM3, todayISO } from "../lib/format";

// Finger joint : panneaux (4,5 / 4 / 2,5 cm) et portes (93 / 83 / 73 / 63)
// aboutés, tenus comme le classeur du client (RECAP + une ligne par jour) et
// son tableau des formats. On compte des pièces par format ; les m³ viennent
// des dimensions du format. Stock à part des avivés. Une pièce produite est à
// poncer, puis poncée ; une sortie part du stock poncé.

type Mode = null | FingerJointKind;

const ENTRY_BUTTONS: { kind: FingerJointKind; label: string }[] = [
  { kind: "PRODUCTION", label: "Journée" },
  { kind: "SORTIE", label: "Sortie" },
  { kind: "INVENTAIRE", label: "Inventaire" },
];

const currentMonth = () => todayISO().slice(0, 7);

/** « 2026-11 » → « novembre 2026 ». */
function monthLabel(m: string, capital = false) {
  const s = new Date(`${m}-01T12:00:00Z`).toLocaleDateString("fr-FR", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
  return capital ? s.charAt(0).toUpperCase() + s.slice(1) : s;
}

function shiftMonth(m: string, delta: number) {
  const d = new Date(Date.UTC(+m.slice(0, 4), +m.slice(5, 7) - 1 + delta, 1));
  return d.toISOString().slice(0, 7);
}

/** « 2026-11-02 » → « lun. 02/11 ». */
function dayLabel(iso: string) {
  return new Date(`${iso}T12:00:00Z`).toLocaleDateString("fr-FR", {
    weekday: "short",
    day: "2-digit",
    month: "2-digit",
    timeZone: "UTC",
  });
}

/** Midi local : la date seule ne doit pas glisser d'un jour en UTC. */
const noon = (iso: string) => new Date(`${iso}T12:00:00`);

/** Zéro = tiret clair : seules les valeurs réelles accrochent l'œil. */
function n(v: number, tone = ""): ReactNode {
  if (v === 0) return <span className="text-brand-500">—</span>;
  return <span className={v < 0 ? "text-red-600" : tone}>{fmtInt(v).replace("-", "−")}</span>;
}

/** m³ en colonne : trois décimales fixes (virgules alignées), zéro = tiret. */
function m3(v: number): ReactNode {
  if (Math.abs(v) < 0.0005) return <span className="text-brand-500">—</span>;
  return <span className={v < 0 ? "text-red-600" : ""}>{fmtDec3(v)}</span>;
}

/** Une pièce seule d'une répartition, pour le m³ d'un format. */
const only = (by: FjBy, code: string): FjBy => ({ [code]: by[code] ?? 0 });

const plural = (k: number, word: string) => `${fmtInt(k)} ${word}${Math.abs(k) > 1 ? "s" : ""}`;

export default function FingerJointPage() {
  const can = useCan();
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const raw = params.get("mois");
  const month = raw && /^\d{4}-(0[1-9]|1[0-2])$/.test(raw) ? raw : currentMonth();
  const [mode, setMode] = useState<Mode>(null);
  const [done, setDone] = useState<string | null>(null);
  const [toDelete, setToDelete] = useState<FingerJointMovementDTO | null>(null);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);

  const q = useQuery({
    queryKey: ["fingerjoint", month],
    queryFn: () => fingerJointApi.month(month),
  });
  const d = q.data;

  function goMonth(m: string) {
    const next = new URLSearchParams(params);
    if (m === currentMonth()) next.delete("mois");
    else next.set("mois", m);
    setParams(next, { replace: true });
  }

  const removeMut = useMutation({
    mutationFn: fingerJointApi.deleteMovement,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["fingerjoint"] });
      setToDelete(null);
    },
  });

  function saved(m: FingerJointMovementDTO) {
    qc.invalidateQueries({ queryKey: ["fingerjoint"] });
    setMode(null);
    const day = new Date(m.movedAt).toLocaleDateString("fr-FR");
    setDone(`${FJ_KIND_LABELS[m.kind]} du ${day} enregistré${m.kind === "INVENTAIRE" ? "" : "e"}.`);
    const m2 = m.movedAt.slice(0, 7);
    if (m2 !== month) goMonth(m2);
  }

  async function exportMonth() {
    setExportError(null);
    setExporting(true);
    try {
      await downloadFile(
        `/finger-joint/recap.xlsx?month=${month}`,
        `Finger joint production ${monthLabel(month).toUpperCase()}.xlsx`
      );
    } catch (e) {
      setExportError(e instanceof Error ? e.message : "Export impossible");
    } finally {
      setExporting(false);
    }
  }

  const products = d ? fjUsedProducts(d) : [FJ_PRODUCTS[0].code];
  const first = d?.months[0];
  const canInventory = can("fingerjoint.edit");
  const canEntry = can("fingerjoint.create");
  const productionDays = d ? d.days.filter((x) => fjSum(x.produced) > 0).length : 0;

  return (
    <>
      <PageHeader
        title="Finger joint"
        subtitle="Panneaux et portes aboutés : production du jour, ponçage, sorties. Stock à part des avivés."
        right={
          can("fingerjoint.export") && (
            <Button size="sm" disabled={exporting || !d} onClick={exportMonth}>
              {exporting ? "Export…" : "Exporter le mois"}
            </Button>
          )
        }
      />
      <div className="mx-auto max-w-page-wide px-4 pb-6 pt-3 short:py-3">
        {exportError && (
          <Notice tone="danger" className="mb-3">
            Export impossible : {exportError}
          </Notice>
        )}

        {q.isLoading && <SkeletonCard lines={3} />}
        {q.isError && (
          <QueryError error={q.error} onRetry={() => q.refetch()}>
            Impossible de charger le finger joint
          </QueryError>
        )}

        {d && (
          <>
            <KpiStrip className="mb-6">
              <Kpi
                bare
                label="En stock aujourd'hui"
                value={fmtInt(fjSum(d.current.total))}
                hint={`pièces · ${fmtM3(fjM3(d.current.total))}`}
              />
              <Kpi
                bare
                tone="parc"
                label="Poncés, prêts à sortir"
                value={fmtInt(fjSum(d.current.sanded))}
                hint={fmtM3(fjM3(d.current.sanded))}
              />
              <Kpi
                bare
                tone="accent"
                label="Reste à poncer"
                value={fmtInt(fjSum(d.current.toSand))}
                hint={fmtM3(fjM3(d.current.toSand))}
              />
              <Kpi
                bare
                label={`Produits en ${monthLabel(month).split(" ")[0]}`}
                value={fmtInt(fjSum(d.totals.produced))}
                hint={`${fmtM3(fjM3(d.totals.produced))} · ${plural(productionDays, "jour")}`}
              />
            </KpiStrip>

            {done && (
              <Notice tone="success" className="mb-4">
                {done}
              </Notice>
            )}

            {(canEntry || canInventory) && (
              <div className="mb-4 flex flex-wrap gap-2">
                {ENTRY_BUTTONS.filter((b) => (b.kind === "INVENTAIRE" ? canInventory : canEntry)).map(
                  (b) => (
                    <Button
                      key={b.kind}
                      size="sm"
                      variant={mode === b.kind ? "primary" : "secondary"}
                      aria-pressed={mode === b.kind}
                      onClick={() => setMode(mode === b.kind ? null : b.kind)}
                    >
                      <IconPlus width={16} height={16} className="-ml-0.5" />
                      {b.label}
                    </Button>
                  )
                )}
              </div>
            )}

            {mode && (
              <EntryForm
                key={mode}
                kind={mode}
                data={d}
                onCancel={() => setMode(null)}
                onSaved={saved}
              />
            )}

            <div className="mb-4 flex items-center justify-between gap-2">
              <Button
                size="sm"
                variant="secondary"
                aria-label="Mois précédent"
                disabled={!first || month <= first}
                onClick={() => goMonth(shiftMonth(month, -1))}
              >
                <IconArrowLeft width={16} height={16} />
                <span className="hidden sm:inline">{monthLabel(shiftMonth(month, -1), true)}</span>
              </Button>
              <h2 className="text-lg font-semibold text-brand-900">{monthLabel(month, true)}</h2>
              <Button
                size="sm"
                variant="secondary"
                aria-label="Mois suivant"
                disabled={month >= currentMonth()}
                onClick={() => goMonth(shiftMonth(month, 1))}
              >
                <span className="hidden sm:inline">{monthLabel(shiftMonth(month, 1), true)}</span>
                <IconArrowRight width={16} height={16} />
              </Button>
            </div>

            <div className="flex flex-col gap-6">
              <Recap d={d} products={products} />
              <DailyTable key={month} d={d} products={products} />
            </div>

            <Journal
              d={d}
              canDelete={(m) => (m.kind === "INVENTAIRE" ? canInventory : can("fingerjoint.delete"))}
              onDelete={setToDelete}
            />
          </>
        )}
      </div>

      <ConfirmDialog
        open={toDelete !== null}
        title={
          toDelete?.kind === "INVENTAIRE"
            ? "Supprimer cet inventaire ?"
            : toDelete?.kind === "SORTIE"
              ? "Supprimer cette sortie ?"
              : "Supprimer cette journée ?"
        }
        confirmLabel="Supprimer"
        pending={removeMut.isPending}
        onConfirm={() => toDelete && removeMut.mutate(toDelete.id)}
        onCancel={() => setToDelete(null)}
      >
        {toDelete?.kind === "INVENTAIRE"
          ? "Le stock repartira de l'inventaire précédent (ou de zéro) et recomptera les saisies depuis."
          : toDelete?.kind === "SORTIE"
            ? "Les pièces reviennent au stock poncé."
            : "La production et le ponçage de cette saisie sont retirés du stock."}
        {removeMut.isError && (
          <div className="mt-3">
            <FormError>
              Suppression impossible
              {removeMut.error instanceof Error ? ` : ${removeMut.error.message}` : "."}
            </FormError>
          </div>
        )}
      </ConfirmDialog>
    </>
  );
}

// Colonne figée à gauche : liseré pour que les chiffres qui défilent dessous
// ne paraissent pas coupés net (téléphone).
const FROZEN_EDGE =
  "[&_td:first-child]:shadow-[inset_-1px_0_0_theme(colors.brand.200)] " +
  "[&_th:first-child]:shadow-[inset_-1px_0_0_theme(colors.brand.200)] " +
  "sm:[&_td:first-child]:shadow-none sm:[&_th:first-child]:shadow-none";

// ── Récap du mois par format (feuille RECAP FINGER-JOINT, tableau des formats) ──

type RecapCol = {
  key: string;
  label: string;
  get: (code: string) => number;
  total: number;
  /** Colonne de m³ (trois décimales), sinon des pièces. */
  m3?: boolean;
  tone?: string;
};

function Recap({ d, products }: { d: FingerJointMonthDTO; products: string[] }) {
  const adj = d.adjustment;
  const cols: RecapCol[] = [
    {
      key: "opening",
      label: "Départ",
      get: (c) => d.opening.total[c] ?? 0,
      total: fjSum(d.opening.total),
    },
    {
      key: "produced",
      label: "Produits",
      get: (c) => d.totals.produced[c] ?? 0,
      total: fjSum(d.totals.produced),
    },
    {
      key: "out",
      label: "Sortis",
      get: (c) => d.totals.out[c] ?? 0,
      total: fjSum(d.totals.out),
      tone: "text-amber-700",
    },
    ...(adj ? [{ key: "adj", label: "Écart", get: (c: string) => adj[c] ?? 0, total: fjSum(adj) }] : []),
    {
      key: "stock",
      label: "Stock",
      get: (c) => d.closing.total[c] ?? 0,
      total: fjSum(d.closing.total),
      tone: "font-semibold text-brand-900",
    },
    {
      key: "sanded",
      label: "dont poncés",
      get: (c) => d.closing.sanded[c] ?? 0,
      total: fjSum(d.closing.sanded),
      tone: "text-parc-700",
    },
    {
      key: "toSand",
      label: "À poncer",
      get: (c) => d.closing.toSand[c] ?? 0,
      total: fjSum(d.closing.toSand),
      tone: "text-accent-600",
    },
    {
      key: "m3produced",
      label: "m³ produits",
      get: (c) => fjM3(only(d.totals.produced, c)),
      total: fjM3(d.totals.produced),
      m3: true,
    },
    {
      key: "m3stock",
      label: "m³ en stock",
      get: (c) => fjM3(only(d.closing.total, c)),
      total: fjM3(d.closing.total),
      m3: true,
    },
  ];
  // Filet avant le premier m³ : les pièces d'un côté, les volumes de l'autre.
  const firstM3 = cols.findIndex((c) => c.m3);
  const cell = (c: RecapCol, i: number) =>
    `py-1.5 pr-3 text-right tabular-nums${i === firstM3 ? " border-l border-brand-100 pl-3" : ""}`;

  return (
    <Card pad="sm">
      <SectionHeading>Récap du mois par format</SectionHeading>
      <TableWrap stickyFirstCol className={FROZEN_EDGE}>
        <table className="w-full text-sm" style={{ minWidth: `${10 + cols.length * 5.5}rem` }}>
          <thead>
            <tr className="whitespace-nowrap text-left text-xs text-brand-500">
              <th className="py-1 pr-3 font-normal">Format</th>
              {cols.map((c, i) => (
                <th
                  key={c.key}
                  className={`py-1 pr-3 text-right font-normal${
                    i === firstM3 ? " border-l border-brand-100 pl-3" : ""
                  }`}
                >
                  {c.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {products.map((code) => {
              const p = fjProduct(code);
              return (
                <tr key={code} className="border-t border-brand-100 text-brand-700">
                  <td className="whitespace-nowrap py-1.5 pr-3">
                    <div className="font-medium text-brand-900">{fjProductLabel(code)}</div>
                    {/* Téléphone : la colonne figée garde la place pour les chiffres. */}
                    {p && (
                      <div className="hidden text-xs tabular-nums text-brand-500 sm:block">
                        {fjDimsLabel(p)} m
                      </div>
                    )}
                  </td>
                  {cols.map((c, i) => (
                    <td key={c.key} className={cell(c, i)}>
                      {c.m3 ? m3(c.get(code)) : n(c.get(code), c.tone)}
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
          {products.length > 1 && (
            <tfoot>
              <tr className="border-t border-brand-300 font-semibold text-brand-900">
                <td className="py-1.5 pr-3">Total</td>
                {cols.map((c, i) => (
                  <td key={c.key} className={cell(c, i)}>
                    {c.m3 ? m3(c.total) : n(c.total)}
                  </td>
                ))}
              </tr>
            </tfoot>
          )}
        </table>
      </TableWrap>
      <p className="mt-2 text-xs text-brand-500">
        En pièces, stock au soir du dernier jour saisi. Les m³ se calculent avec les dimensions du
        format.
        {adj && " Un inventaire tombe dans le mois : l'écart est la différence entre le comptage et le stock calculé."}
      </p>
    </Card>
  );
}

// ── Suivi jour par jour (feuille du mois), tous formats ou un seul ──

type DayLike = Pick<FingerJointDayDTO, "produced" | "sandedToday" | "out" | "stock">;

/** flow : mouvement du jour (vide sur la ligne de départ) ; sinon état du soir. */
type Col = { key: string; label: string; get: (x: DayLike) => FjBy; flow?: boolean; tone?: string };

const COLS: Col[] = [
  { key: "produced", label: "Produits", get: (x) => x.produced, flow: true },
  { key: "sanded", label: "Poncés", get: (x) => x.sandedToday, flow: true, tone: "text-parc-700" },
  { key: "out", label: "Sortis", get: (x) => x.out, flow: true, tone: "text-amber-700" },
  { key: "stock", label: "Stock", get: (x) => x.stock.total, tone: "font-medium text-brand-900" },
  { key: "sandedStock", label: "dont poncés", get: (x) => x.stock.sanded },
  { key: "toSand", label: "À poncer", get: (x) => x.stock.toSand, tone: "text-accent-600" },
];

function DailyTable({ d, products }: { d: FingerJointMonthDTO; products: string[] }) {
  // null = tous les formats (sommes en pièces).
  const [view, setView] = useState<string | null>(null);
  const current = view && products.includes(view) ? view : null;
  const pick = (by: FjBy) => (current ? (by[current] ?? 0) : fjSum(by));

  const negative = products.filter((c) =>
    d.days.some((x) => (x.stock.sanded[c] ?? 0) < 0 || (x.stock.toSand[c] ?? 0) < 0)
  );

  if (d.days.length === 0) {
    return (
      <EmptyState>
        Aucune saisie en {monthLabel(d.month)}. Le stock de départ est celui de la fin du mois
        précédent : {plural(fjSum(d.opening.total), "pièce")}, dont{" "}
        {plural(fjSum(d.opening.sanded), "poncée")}.
      </EmptyState>
    );
  }

  // Un format : ses jours seulement (mouvement ou inventaire).
  const days = current
    ? d.days.filter(
        (x) => x.inventory || x.produced[current] || x.sandedToday[current] || x.out[current]
      )
    : d.days;

  const row = (x: DayLike, flows: boolean) =>
    COLS.map((c) => (
      <td key={c.key} className="py-1.5 pr-3 text-right tabular-nums">
        {c.flow && !flows ? null : n(pick(c.get(x)), c.tone)}
      </td>
    ));

  return (
    <section className="min-w-0">
      <SectionHeading>Jour par jour</SectionHeading>
      {products.length > 1 && (
        <div className="mb-3 flex flex-wrap gap-2" role="group" aria-label="Format affiché">
          <Chip selected={!current} onClick={() => setView(null)}>
            Tous les formats
          </Chip>
          {products.map((c) => (
            <Chip key={c} selected={current === c} onClick={() => setView(c)}>
              {fjProductLabel(c)}
            </Chip>
          ))}
        </div>
      )}
      {negative.length > 0 && (
        <Notice tone="warn" className="mb-3">
          Un stock passe en négatif ({negative.map(fjProductLabel).join(", ")}) : plus de pièces
          poncées que produites, ou plus de sorties que de pièces poncées. Vérifier les saisies du
          jour en rouge, ou saisir un inventaire.
        </Notice>
      )}
      <Card pad="sm">
        <TableWrap stickyFirstCol className={FROZEN_EDGE}>
          <table className="w-full text-sm" style={{ minWidth: `${8 + COLS.length * 5}rem` }}>
            <thead>
              <tr className="whitespace-nowrap text-left text-xs text-brand-500">
                <th className="py-1 pr-3 font-normal">Jour</th>
                {COLS.map((c) => (
                  <th key={c.key} className="py-1 pr-3 text-right font-normal">
                    {c.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              <tr className="border-t border-brand-100 italic text-brand-600">
                <td className="whitespace-nowrap py-1.5 pr-3">Départ</td>
                {row({ ...d.totals, stock: d.opening }, false)}
              </tr>
              {days.map((x) => (
                <tr
                  key={x.date}
                  className={`border-t border-brand-100 text-brand-700${x.inventory ? " bg-brand-50" : ""}`}
                >
                  {/* Colonne figée : fond blanc imposé, sauf la teinte d'inventaire. */}
                  <td
                    className={`whitespace-nowrap py-1.5 pr-3 tabular-nums text-brand-900${
                      x.inventory ? " !bg-brand-50" : ""
                    }`}
                  >
                    {dayLabel(x.date)}
                    {x.inventory && (
                      <Badge tone="info" className="ml-2">
                        Inventaire
                      </Badge>
                    )}
                  </td>
                  {row(x, true)}
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t border-brand-300 font-semibold text-brand-900">
                <td className="py-1.5 pr-3">Total</td>
                {row({ ...d.totals, stock: d.closing }, true)}
              </tr>
            </tfoot>
          </table>
        </TableWrap>
      </Card>
      <p className="mt-2 text-xs text-brand-500">
        {current
          ? `${fjProductLabel(current)}, stock au soir de chaque jour.`
          : products.length > 1
            ? "Tous formats confondus, en pièces ; stock au soir de chaque jour."
            : "Stock au soir de chaque jour."}{" "}
        Une sortie part du stock poncé : le reste à poncer ne bouge pas.
      </p>
    </section>
  );
}

// ── Saisies du mois ──

const KIND_TONE: Record<FingerJointKind, "info" | "amber" | "parc"> = {
  INVENTAIRE: "info",
  SORTIE: "amber",
  PRODUCTION: "parc",
};

function linesSummary(m: FingerJointMovementDTO) {
  if (m.kind === "INVENTAIRE") {
    // Un inventaire porte tous les formats : seuls les non nuls se lisent.
    const counted = m.lines.filter((l) => l.count || l.sanded);
    const parts = counted.map(
      (l) =>
        `${fjProductLabel(l.product)} : ${plural(l.count, "compté")}, dont ${plural(l.sanded, "poncé")}`
    );
    if (!parts.length) return "Tout à 0";
    return [...parts, "autres formats à 0"].join(" · ");
  }
  return m.lines
    .map((l) => {
      const label = fjProductLabel(l.product);
      if (m.kind === "SORTIE") return `${label} : ${fmtInt(l.count)}`;
      const parts = [
        l.count ? plural(l.count, "produit") : null,
        l.sanded ? plural(l.sanded, "poncé") : null,
      ];
      return `${label} : ${parts.filter(Boolean).join(", ")}`;
    })
    .join(" · ");
}

function Journal({
  d,
  canDelete,
  onDelete,
}: {
  d: FingerJointMonthDTO;
  canDelete: (m: FingerJointMovementDTO) => boolean;
  onDelete: (m: FingerJointMovementDTO) => void;
}) {
  if (d.movements.length === 0) return null;
  return (
    <section className="mt-8">
      <SectionHeading>Saisies du mois</SectionHeading>
      <Card>
        <ul className="divide-y divide-brand-100">
          {d.movements.map((m) => (
            <li key={m.id} className="flex items-start justify-between gap-2 py-2.5">
              <div className="min-w-0 text-sm">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-brand-900">
                  <span className="font-medium tabular-nums">
                    {new Date(m.movedAt).toLocaleDateString("fr-FR")}
                  </span>
                  <Badge tone={KIND_TONE[m.kind]}>{FJ_KIND_LABELS[m.kind]}</Badge>
                  {m.reference && <span className="text-brand-700">{m.reference}</span>}
                </div>
                <div className="mt-0.5 tabular-nums text-brand-600">{linesSummary(m)}</div>
                {(m.note || m.sourceFile || m.createdBy) && (
                  <div className="mt-0.5 text-brand-500">
                    {[
                      m.note,
                      m.sourceFile ? `repris du classeur « ${m.sourceFile} »` : null,
                      m.createdBy,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </div>
                )}
              </div>
              {canDelete(m) && (
                <Button size="sm" variant="ghost-danger" onClick={() => onDelete(m)}>
                  Supprimer
                </Button>
              )}
            </li>
          ))}
        </ul>
      </Card>
    </section>
  );
}

// ── Saisie : journée, sortie, inventaire ──

type Counts = Record<string, { count: string; sanded: string }>;

type FormText = { title: string; count: string; sanded: string; save: string };

const FORM_TEXT: Record<FingerJointKind, FormText> = {
  PRODUCTION: {
    title: "Journée de production",
    count: "Produits",
    sanded: "Poncés",
    save: "Enregistrer la journée",
  },
  SORTIE: {
    title: "Sortie",
    count: "Sortis",
    sanded: "",
    save: "Enregistrer la sortie",
  },
  INVENTAIRE: {
    title: "Inventaire",
    count: "Comptés",
    sanded: "dont poncés",
    save: "Enregistrer l'inventaire",
  },
};

const FAMILIES: FjFamily[] = ["PANNEAU", "PORTE"];

const toInt = (s: string) => (s.trim() === "" ? 0 : Number(s));
const validInt = (s: string) => s.trim() === "" || /^\d{1,6}$/.test(s.trim());

function EntryForm({
  kind,
  data,
  onCancel,
  onSaved,
}: {
  kind: FingerJointKind;
  data: FingerJointMonthDTO;
  onCancel: () => void;
  onSaved: (m: FingerJointMovementDTO) => void;
}) {
  const [date, setDate] = useState(todayISO());
  const [reference, setReference] = useState("");
  const [note, setNote] = useState("");
  const [counts, setCounts] = useState<Counts>(() =>
    Object.fromEntries(FJ_PRODUCTS.map((p) => [p.code, { count: "", sanded: "" }]))
  );
  const [error, setError] = useState<string | null>(null);

  const mut = useMutation({
    mutationFn: fingerJointApi.createMovement,
    onSuccess: onSaved,
    onError: (e: Error) => setError(e.message),
  });

  const two = kind !== "SORTIE";
  const lines = FJ_PRODUCTS.map((p) => ({
    product: p.code,
    count: toInt(counts[p.code].count),
    sanded: two ? toInt(counts[p.code].sanded) : 0,
  }));
  const typed = FJ_PRODUCTS.every(
    (p) => validInt(counts[p.code].count) && validInt(counts[p.code].sanded)
  );
  // Inventaire : plus de poncés que de comptés est refusé par l'API.
  const allValid = typed && (kind !== "INVENTAIRE" || lines.every((l) => l.sanded <= l.count));
  const anything =
    kind === "INVENTAIRE"
      ? FJ_PRODUCTS.some((p) => counts[p.code].count.trim() !== "")
      : lines.some((l) => l.count > 0 || l.sanded > 0);

  // Avertissements non bloquants (le terrain peut être en avance sur la saisie).
  const warnings = (() => {
    const w: string[] = [];
    const cur = data.current;
    for (const l of lines) {
      const label = fjProductLabel(l.product);
      const toSand = (cur.toSand[l.product] ?? 0) + l.count;
      const sanded = cur.sanded[l.product] ?? 0;
      if (kind === "PRODUCTION" && l.sanded > toSand) {
        w.push(
          `${label} : ${fmtInt(l.sanded)} poncés pour ${fmtInt(toSand)} à poncer — ` +
            "le reste à poncer passera en négatif."
        );
      }
      if (kind === "SORTIE" && l.count > sanded) {
        w.push(
          `${label} : ${fmtInt(l.count)} sortis pour ${fmtInt(sanded)} poncés en stock — ` +
            "le stock poncé passera en négatif."
        );
      }
      if (kind === "INVENTAIRE" && l.sanded > l.count) {
        w.push(`${label} : plus de poncés que de comptés.`);
      }
    }
    if (kind === "PRODUCTION") {
      const same = data.movements.some(
        (m) => m.kind === "PRODUCTION" && m.movedAt.slice(0, 10) === date
      );
      if (same) {
        const day = new Date(`${date}T12:00:00`).toLocaleDateString("fr-FR");
        w.push(`Une journée est déjà saisie le ${day} : celle-ci s'y ajoutera.`);
      }
    }
    return w;
  })();

  function set(code: string, field: "count" | "sanded", v: string) {
    setCounts((c) => ({ ...c, [code]: { ...c[code], [field]: v } }));
  }

  function save() {
    setError(null);
    mut.mutate({
      kind,
      movedAt: noon(date),
      reference: reference.trim() || undefined,
      note: note.trim() || undefined,
      lines: lines.filter((l) => kind === "INVENTAIRE" || l.count > 0 || l.sanded > 0),
    });
  }

  /** Repère sous le format : ce que le stock en dit aujourd'hui. */
  function stockHint(code: string): string | null {
    const cur = data.current;
    if (kind === "SORTIE") {
      const s = cur.sanded[code] ?? 0;
      return s ? `${fmtInt(s)} poncé${s > 1 ? "s" : ""} en stock` : null;
    }
    if (kind === "PRODUCTION") {
      const t = cur.toSand[code] ?? 0;
      return t ? `${fmtInt(t)} à poncer` : null;
    }
    const t = cur.total[code] ?? 0;
    return t ? `calculé : ${fmtInt(t)}` : null;
  }

  const txt = FORM_TEXT[kind];
  const grid = two
    ? "grid-cols-[minmax(0,1fr)_5.5rem_5.5rem]"
    : "grid-cols-[minmax(0,1fr)_7rem]";

  const numInput = (code: string, field: "count" | "sanded", label: string) => {
    const v = counts[code][field];
    const ok = validInt(v);
    return (
      <Input
        inputMode="numeric"
        value={v}
        onChange={(e) => set(code, field, e.target.value)}
        placeholder="0"
        aria-label={`${fjProductLabel(code)} : ${label}`}
        aria-invalid={!ok || undefined}
        className={`text-right tabular-nums${ok ? "" : ` ${inputErrorCls}`}`}
      />
    );
  };

  return (
    <Card className="mb-6">
      <h3 className="mb-3 text-base font-semibold text-brand-900">{txt.title}</h3>
      {kind === "INVENTAIRE" && (
        <Notice tone="warn" className="mb-3">
          L'inventaire remplace le stock calculé. C'est un comptage de fin de journée : il contient
          déjà la production, le ponçage et les sorties de sa date, et seules les saisies du lendemain
          ou après s'y ajoutent. Compter tous les formats : un format laissé vide compte pour 0.
        </Notice>
      )}
      {kind === "SORTIE" && (
        <p className="mb-3 text-sm text-brand-600">Une sortie part du stock poncé.</p>
      )}
      {kind === "PRODUCTION" && (
        <p className="mb-3 text-sm text-brand-600">
          Pièces sorties de la presse ce jour-là, et pièces entièrement poncées (même produites un
          autre jour). Porte 63 : compter les portes une fois la grande planche coupée. Un jour de
          ponçage seul : laisser « Produits » vide.
        </p>
      )}

      <div className="mb-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Field label={kind === "INVENTAIRE" ? "Date du comptage" : "Date"}>
          <DateField value={date} max={todayISO()} onChange={setDate} />
        </Field>
        {kind === "SORTIE" && (
          <Field label="Client / bon de sortie">
            <Input value={reference} onChange={(e) => setReference(e.target.value)} maxLength={60} />
          </Field>
        )}
        <Field label="Note" className={kind === "SORTIE" ? "" : "sm:col-span-2"}>
          <Input value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />
        </Field>
      </div>

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        {FAMILIES.map((f) => (
          <fieldset key={f} className="rounded-lg bg-brand-50 p-3 ring-1 ring-inset ring-brand-100">
            <legend className="sr-only">{FJ_FAMILY_LABELS[f]}</legend>
            <div className={`grid ${grid} items-center gap-x-2 gap-y-2`}>
              <div className="text-sm font-semibold text-brand-900" aria-hidden>
                {FJ_FAMILY_LABELS[f]}
              </div>
              <div className="text-right text-xs text-brand-500" aria-hidden>
                {txt.count}
              </div>
              {two && (
                <div className="text-right text-xs text-brand-500" aria-hidden>
                  {txt.sanded}
                </div>
              )}
              {FJ_PRODUCTS.filter((p) => p.family === f).map((p) => {
                const hint = stockHint(p.code);
                return (
                  <Fragment key={p.code}>
                    <div className="min-w-0">
                      <div className="text-sm text-brand-900">{p.label}</div>
                      {hint && <div className="text-xs text-brand-500">{hint}</div>}
                    </div>
                    {numInput(p.code, "count", txt.count)}
                    {two && numInput(p.code, "sanded", txt.sanded)}
                  </Fragment>
                );
              })}
            </div>
          </fieldset>
        ))}
      </div>

      {!typed && (
        <div className="mt-3">
          <FormError>Nombres entiers seulement.</FormError>
        </div>
      )}
      {warnings.length > 0 && (
        <Notice tone="warn" className="mt-3">
          {warnings.map((w) => (
            <div key={w}>{w}</div>
          ))}
        </Notice>
      )}
      {error && (
        <div className="mt-3">
          <FormError>{error}</FormError>
        </div>
      )}
      <div className="mt-3 flex gap-2">
        <Button variant="secondary" size="lg" onClick={onCancel}>
          Annuler
        </Button>
        <Button
          variant="primary"
          size="lg"
          className="flex-1"
          onClick={save}
          disabled={mut.isPending || !allValid || !anything || !date}
        >
          {mut.isPending ? "Enregistrement…" : txt.save}
        </Button>
      </div>
    </Card>
  );
}
