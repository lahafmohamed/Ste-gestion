import { useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import {
  FJ_KIND_LABELS,
  FJ_THICKNESSES_MM,
  fjSum,
  fjThicknessLabel,
  type FingerJointDayDTO,
  type FingerJointKind,
  type FingerJointMonthDTO,
  type FingerJointMovementDTO,
  type FjBy,
} from "@ste/shared";
import { PageHeader } from "../components/Layout";
import Badge from "../components/ui/Badge";
import Button from "../components/ui/Button";
import Card, { Kpi, KpiStrip, SectionHeading } from "../components/ui/Card";
import ConfirmDialog from "../components/ui/ConfirmDialog";
import DateField from "../components/ui/DateField";
import { EmptyState, FormError, Notice, QueryError } from "../components/ui/Feedback";
import Input, { Field } from "../components/ui/Input";
import { SkeletonCard } from "../components/ui/Skeleton";
import { TableWrap } from "../components/ui/Table";
import { IconArrowLeft, IconArrowRight, IconPlus } from "../components/icons";
import { downloadFile, fingerJointApi } from "../lib/api";
import { useCan } from "../lib/auth";
import { fmtInt, todayISO } from "../lib/format";

// Finger joint : panneaux aboutés 4,5 et 2,5 cm, tenus comme le classeur du
// client (RECAP + une ligne par jour). Stock à part des avivés. Un panneau
// produit est à poncer, puis poncé ; une sortie part du stock poncé.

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

/** Épaisseurs qui portent quelque chose ce mois-ci (au moins le 4,5 cm). */
function usedThicknesses(d: FingerJointMonthDTO): number[] {
  const used = d.thicknesses.filter((t) => {
    const k = String(t);
    const all = [d.opening.total, d.closing.total, d.current.total];
    if (all.some((by) => by[k])) return true;
    return d.days.some((x) => x.produced[k] || x.out[k] || x.sandedToday[k] || x.stock.total[k]);
  });
  return used.length ? used : [d.thicknesses[0]];
}

/** « 4,5 cm 577 · 2,5 cm 12 » — détail par épaisseur sous une tuile. */
function split(by: FjBy, ths: number[]) {
  if (ths.length < 2) return ths.length ? fjThicknessLabel(ths[0]) : undefined;
  return ths.map((t) => `${fjThicknessLabel(t)} ${fmtInt(by[String(t)] ?? 0)}`).join(" · ");
}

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

  const ths = d ? usedThicknesses(d) : [...FJ_THICKNESSES_MM].slice(0, 1);
  const first = d?.months[0];
  const canInventory = can("fingerjoint.edit");
  const canEntry = can("fingerjoint.create");

  return (
    <>
      <PageHeader
        title="Finger joint"
        subtitle="Panneaux aboutés : production du jour, ponçage, sorties. Stock à part des avivés."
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
                hint={split(d.current.total, ths)}
              />
              <Kpi
                bare
                tone="parc"
                label="Poncés, prêts à sortir"
                value={fmtInt(fjSum(d.current.sanded))}
                hint={split(d.current.sanded, ths)}
              />
              <Kpi
                bare
                tone="accent"
                label="Reste à poncer"
                value={fmtInt(fjSum(d.current.toSand))}
                hint={split(d.current.toSand, ths)}
              />
              <Kpi
                bare
                label={`Produits en ${monthLabel(month).split(" ")[0]}`}
                value={fmtInt(fjSum(d.totals.produced))}
                hint={`${d.days.filter((x) => fjSum(x.produced) > 0).length} jours de production`}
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

            <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,20rem)_minmax(0,1fr)] lg:items-start">
              <Recap d={d} ths={ths} />
              <DailyTable d={d} ths={ths} />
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
            ? "Les panneaux reviennent au stock poncé."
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

// ── Récap du mois (feuille RECAP FINGER-JOINT) ──

function Recap({ d, ths }: { d: FingerJointMonthDTO; ths: number[] }) {
  const rows: { label: string; by: FjBy; strong?: boolean; sub?: boolean; tone?: string }[] = [
    { label: "Stock départ", by: d.opening.total },
    { label: "Production", by: d.totals.produced },
    { label: "Sorties", by: d.totals.out, tone: "text-amber-700" },
    ...(d.adjustment ? [{ label: "Écart d'inventaire", by: d.adjustment }] : []),
    { label: "Stock restant", by: d.closing.total, strong: true },
    { label: "dont poncés", by: d.closing.sanded, sub: true, tone: "text-parc-700" },
    { label: "reste à poncer", by: d.closing.toSand, sub: true, tone: "text-accent-600" },
  ];
  const multi = ths.length > 1;
  return (
    <Card pad="sm">
      <SectionHeading>Récap du mois</SectionHeading>
      <table className="w-full text-sm">
        {multi && (
          <thead>
            <tr className="text-left text-xs text-brand-500">
              <th className="py-1 pr-3 font-normal" />
              {ths.map((t) => (
                <th key={t} className="py-1 pr-3 text-right font-normal">
                  {fjThicknessLabel(t)}
                </th>
              ))}
              <th className="py-1 text-right font-normal">Total</th>
            </tr>
          </thead>
        )}
        <tbody>
          {rows.map((r) => (
            <tr
              key={r.label}
              className={`border-t border-brand-100 ${
                r.strong ? "font-semibold text-brand-900" : "text-brand-700"
              }`}
            >
              <td className={`py-1.5 pr-3${r.sub ? " pl-3" : ""}`}>{r.label}</td>
              {multi &&
                ths.map((t) => (
                  <td key={t} className="py-1.5 pr-3 text-right tabular-nums">
                    {n(r.by[String(t)] ?? 0, r.tone)}
                  </td>
                ))}
              <td className="py-1.5 text-right tabular-nums">{n(fjSum(r.by), r.tone)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {!multi && <p className="mt-2 text-xs text-brand-500">Panneaux {fjThicknessLabel(ths[0])}.</p>}
      {d.adjustment && (
        <p className="mt-2 text-xs text-brand-500">
          Un inventaire tombe dans le mois : l'écart est la différence entre le comptage et le stock
          calculé.
        </p>
      )}
    </Card>
  );
}

// ── Suivi jour par jour (feuille du mois) ──

// Colonne figée à gauche : liseré pour que les chiffres qui défilent dessous
// ne paraissent pas coupés net (téléphone).
const FROZEN_EDGE =
  "[&_td:first-child]:shadow-[inset_-1px_0_0_theme(colors.brand.200)] " +
  "[&_th:first-child]:shadow-[inset_-1px_0_0_theme(colors.brand.200)] " +
  "sm:[&_td:first-child]:shadow-none sm:[&_th:first-child]:shadow-none";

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

function DailyTable({ d, ths }: { d: FingerJointMonthDTO; ths: number[] }) {
  const multi = ths.length > 1;
  const negative = d.days.some((x) =>
    ths.some((t) => (x.stock.sanded[String(t)] ?? 0) < 0 || (x.stock.toSand[String(t)] ?? 0) < 0)
  );

  if (d.days.length === 0) {
    return (
      <EmptyState>
        Aucune saisie en {monthLabel(d.month)}. Le stock de départ est celui de la fin du mois
        précédent : {fmtInt(fjSum(d.opening.total))} panneaux, dont{" "}
        {fmtInt(fjSum(d.opening.sanded))} poncés.
      </EmptyState>
    );
  }

  // Une colonne par épaisseur + total quand deux épaisseurs portent ce mois-ci.
  const cells = (by: FjBy, tone?: string) =>
    multi
      ? [...ths.map((t) => n(by[String(t)] ?? 0, tone)), n(fjSum(by), tone)]
      : [n(fjSum(by), tone)];
  const span = multi ? ths.length + 1 : 1;
  // Une ligne : chaque colonne, par épaisseur (+ total) ; `flows` = false sur
  // la ligne de départ, qui n'a que des états.
  const row = (x: DayLike, flows: boolean) =>
    COLS.flatMap((c) =>
      (c.flow && !flows ? Array<ReactNode>(span).fill(null) : cells(c.get(x), c.tone)).map(
        (v, i) => (
          <td key={`${c.key}-${i}`} className="py-1.5 pr-3 text-right tabular-nums">
            {v}
          </td>
        )
      )
    );

  return (
    <div className="min-w-0">
      {negative && (
        <Notice tone="warn" className="mb-3">
          Un stock passe en négatif : plus de panneaux poncés que produits, ou plus de sorties que de
          panneaux poncés. Vérifier les saisies du jour en rouge, ou saisir un inventaire.
        </Notice>
      )}
      <Card pad="sm">
        <TableWrap stickyFirstCol className={FROZEN_EDGE}>
          <table
            className="w-full text-sm"
            style={{ minWidth: `${8 + COLS.length * span * 4.5}rem` }}
          >
            <thead>
              <tr className="whitespace-nowrap text-left text-xs text-brand-500">
                <th className="py-1 pr-3 font-normal" rowSpan={multi ? 2 : 1}>
                  Jour
                </th>
                {COLS.map((c) => (
                  <th
                    key={c.key}
                    colSpan={span}
                    className={`py-1 pr-3 font-normal ${multi ? "text-center" : "text-right"}`}
                  >
                    {c.label}
                  </th>
                ))}
              </tr>
              {multi && (
                <tr className="whitespace-nowrap text-xs text-brand-500">
                  {COLS.map((c) =>
                    [...ths.map((t) => fjThicknessLabel(t)), "Total"].map((l) => (
                      <th key={`${c.key}-${l}`} className="py-1 pr-3 text-right font-normal">
                        {l}
                      </th>
                    ))
                  )}
                </tr>
              )}
            </thead>
            <tbody>
              <tr className="border-t border-brand-100 italic text-brand-600">
                <td className="whitespace-nowrap py-1.5 pr-3">Départ</td>
                {row({ ...d.totals, stock: d.opening }, false)}
              </tr>
              {d.days.map((x) => (
                <tr
                  key={x.date}
                  className={`border-t border-brand-100 text-brand-700${x.inventory ? " bg-brand-50" : ""}`}
                >
                  <td className="whitespace-nowrap py-1.5 pr-3 tabular-nums text-brand-900">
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
        Stock au soir de chaque jour. Une sortie part du stock poncé : le reste à poncer ne bouge pas.
      </p>
    </div>
  );
}

// ── Saisies du mois ──

const KIND_TONE: Record<FingerJointKind, "info" | "amber" | "parc"> = {
  INVENTAIRE: "info",
  SORTIE: "amber",
  PRODUCTION: "parc",
};

function linesSummary(m: FingerJointMovementDTO) {
  return m.lines
    .map((l) => {
      const th = fjThicknessLabel(l.thicknessMm);
      if (m.kind === "PRODUCTION") {
        const parts = [
          l.count ? `${fmtInt(l.count)} produits` : null,
          l.sanded ? `${fmtInt(l.sanded)} poncés` : null,
        ];
        return `${th} : ${parts.filter(Boolean).join(", ")}`;
      }
      if (m.kind === "SORTIE") return `${th} : ${fmtInt(l.count)} panneaux`;
      return `${th} : ${fmtInt(l.count)} comptés, dont ${fmtInt(l.sanded)} poncés`;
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
    sanded: "Entièrement poncés",
    save: "Enregistrer la journée",
  },
  SORTIE: {
    title: "Sortie de panneaux",
    count: "Panneaux sortis",
    sanded: "",
    save: "Enregistrer la sortie",
  },
  INVENTAIRE: {
    title: "Inventaire des panneaux",
    count: "Panneaux comptés",
    sanded: "dont poncés",
    save: "Enregistrer l'inventaire",
  },
};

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
    Object.fromEntries(FJ_THICKNESSES_MM.map((t) => [String(t), { count: "", sanded: "" }]))
  );
  const [error, setError] = useState<string | null>(null);

  const mut = useMutation({
    mutationFn: fingerJointApi.createMovement,
    onSuccess: onSaved,
    onError: (e: Error) => setError(e.message),
  });

  const lines = FJ_THICKNESSES_MM.map((t) => ({
    thicknessMm: t,
    count: toInt(counts[String(t)].count),
    sanded: kind === "SORTIE" ? 0 : toInt(counts[String(t)].sanded),
  }));
  // Inventaire : plus de poncés que de panneaux comptés est refusé par l'API.
  const allValid =
    FJ_THICKNESSES_MM.every(
      (t) => validInt(counts[String(t)].count) && validInt(counts[String(t)].sanded)
    ) && (kind !== "INVENTAIRE" || lines.every((l) => l.sanded <= l.count));
  const anything =
    kind === "INVENTAIRE"
      ? FJ_THICKNESSES_MM.some((t) => counts[String(t)].count.trim() !== "")
      : lines.some((l) => l.count > 0 || l.sanded > 0);

  // Avertissements non bloquants (le terrain peut être en avance sur la saisie).
  const warnings = (() => {
    const w: string[] = [];
    const cur = data.current;
    for (const l of lines) {
      const k = String(l.thicknessMm);
      const th = fjThicknessLabel(l.thicknessMm);
      const toSand = (cur.toSand[k] ?? 0) + l.count;
      if (kind === "PRODUCTION" && l.sanded > toSand) {
        w.push(
          `${th} : ${fmtInt(l.sanded)} poncés pour ${fmtInt(toSand)} à poncer — ` +
            "le reste à poncer passera en négatif."
        );
      }
      if (kind === "SORTIE" && l.count > (cur.sanded[k] ?? 0)) {
        w.push(
          `${th} : ${fmtInt(l.count)} sortis pour ${fmtInt(cur.sanded[k] ?? 0)} poncés en stock — ` +
            "le stock poncé passera en négatif."
        );
      }
      if (kind === "INVENTAIRE" && l.sanded > l.count) {
        w.push(`${th} : plus de poncés que de panneaux comptés.`);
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

  function set(t: number, field: "count" | "sanded", v: string) {
    setCounts((c) => ({ ...c, [String(t)]: { ...c[String(t)], [field]: v } }));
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

  const txt = FORM_TEXT[kind];

  return (
    <Card className="mb-6">
      <h3 className="mb-3 text-base font-semibold text-brand-900">{txt.title}</h3>
      {kind === "INVENTAIRE" && (
        <Notice tone="warn" className="mb-3">
          L'inventaire remplace le stock calculé. C'est un comptage de fin de journée : il contient
          déjà la production, le ponçage et les sorties de sa date, et seules les saisies du lendemain
          ou après s'y ajoutent. Compter toutes les épaisseurs.
        </Notice>
      )}
      {kind === "SORTIE" && (
        <p className="mb-3 text-sm text-brand-600">Une sortie part du stock poncé.</p>
      )}
      {kind === "PRODUCTION" && (
        <p className="mb-3 text-sm text-brand-600">
          Panneaux sortis de la presse ce jour-là, et panneaux entièrement poncés (même produits un
          autre jour). Un jour de ponçage seul : laisser « Produits » vide.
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

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {FJ_THICKNESSES_MM.map((t) => {
          const c = counts[String(t)];
          return (
            <fieldset key={t} className="rounded-lg bg-brand-50 p-3 ring-1 ring-inset ring-brand-100">
              <legend className="sr-only">{fjThicknessLabel(t)}</legend>
              <div className="mb-2 text-sm font-semibold text-brand-900">{fjThicknessLabel(t)}</div>
              <div className={`grid gap-3 ${kind === "SORTIE" ? "grid-cols-1" : "grid-cols-2"}`}>
                <Field label={txt.count} error={validInt(c.count) ? undefined : "Nombre entier"}>
                  <Input
                    inputMode="numeric"
                    value={c.count}
                    onChange={(e) => set(t, "count", e.target.value)}
                    placeholder="0"
                    className="text-right tabular-nums"
                  />
                </Field>
                {kind !== "SORTIE" && (
                  <Field label={txt.sanded} error={validInt(c.sanded) ? undefined : "Nombre entier"}>
                    <Input
                      inputMode="numeric"
                      value={c.sanded}
                      onChange={(e) => set(t, "sanded", e.target.value)}
                      placeholder="0"
                      className="text-right tabular-nums"
                    />
                  </Field>
                )}
              </div>
            </fieldset>
          );
        })}
      </div>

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
