import { useMemo, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import {
  FJ_FAMILY_LABELS,
  FJ_PRODUCTS,
  fjM3,
  fjSum,
  suiviColumnIndex,
  suiviColumnLabel,
  type ContainerDTO,
  type ContractDTO,
  type ContractOverviewDTO,
  type FjBy,
  type FjFamily,
  type ParcOverviewDTO,
  type ParcQueueTruckDTO,
  type ParcTruckDTO,
  type SizeGroup,
} from "@ste/shared";
import {
  containersApi,
  contractsApi,
  dashboardApi,
  expensesApi,
  fingerJointApi,
  stockApi,
} from "../lib/api";
import { useCan } from "../lib/auth";
import { fmtDec3, fmtFcfa, fmtInt, fmtM3, fmtPct, todayISO } from "../lib/format";
import { truckLabel } from "../lib/trucks";
import { rememberSelectedContract } from "../hooks/useSelectedContract";
import { PageHeader } from "../components/Layout";
import { QuotaTrack } from "../components/QuotaGauge";
import Badge from "../components/ui/Badge";
import { SectionHeading, cardCls } from "../components/ui/Card";
import { EmptyState, Notice, QueryError } from "../components/ui/Feedback";
import { SkeletonLine } from "../components/ui/Skeleton";
import {
  IconArrowRight,
  IconBox,
  IconCheck,
  IconChevronRight,
  IconContract,
  IconFingerJoint,
  IconLedger,
  IconLogs,
  IconSaw,
  IconTruck,
} from "../components/icons";
import CloseContractButton from "../components/CloseContractButton";
import { accountOf } from "../components/ExpenseAccounts";

// Tableau de bord — neuf cartes sur quatre colonnes. En haut, le chemin du
// bois : en brousse, sur parc, non cubés, à scier. Dessous, ce qui en sort
// et ce qui se doit : stock d'avivés, finger joint, compte IBE, contrats en
// cours ; les contrats terminés (à clôturer) passent sur une troisième
// rangée. Puis le détail : stock par taille et file du parc. Chaque carte
// ouvre la page qui permet d'agir dessus.

const FOCUS =
  "focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent-500";

/** « 3 camions », « 1 camion ». */
const plural = (n: number, word: string) => `${fmtInt(n)} ${word}${n > 1 ? "s" : ""}`;

/** Jours calendaires écoulés depuis l'arrivée (0 = aujourd'hui). */
function daysSince(iso: string): number {
  const d = new Date(iso);
  const now = new Date();
  const a = Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
  const b = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.max(Math.round((b - a) / 86_400_000), 0);
}

function sinceLabel(days: number): string {
  if (days === 0) return "aujourd'hui";
  if (days === 1) return "hier";
  return `${fmtInt(days)} j`;
}

/** « arrivé hier », « arrivé il y a 4 j ». */
function arrivedLabel(days: number): string {
  return days <= 1 ? `arrivé ${sinceLabel(days)}` : `arrivé il y a ${sinceLabel(days)}`;
}

/** Lien discret à droite d'un titre de section. */
function MoreLink({ to, children }: { to: string; children: ReactNode }) {
  return (
    <Link
      to={to}
      className={`group -mr-2 inline-flex min-h-touch items-center gap-1 rounded-lg px-2 text-sm font-medium text-accent-700 transition-colors hover:bg-accent-50 hover:text-accent-800 ${FOCUS}`}
    >
      {children}
      <IconArrowRight
        width={16}
        height={16}
        className="transition-transform duration-150 ease-out group-hover:translate-x-0.5 motion-reduce:transition-none"
      />
    </Link>
  );
}

// ── Parc : une carte par étape ─────────────────────────────────────────

// Une teinte par étape, reprise par la barre de répartition, les pastilles
// et le liseré des cartes de la première rangée (le chemin du bois) :
// sève foncée = la brousse, pierre = le parc, ambre = rien n'est cubé (ce
// qui presse), sève = le billonnage, teck = la scierie.
const STAGE = {
  brousse: { dot: "bg-parc-700", edge: "border-l-parc-700" },
  onparc: { dot: "bg-brand-500", edge: "border-l-brand-500" },
  spread: { dot: "bg-amber-500", edge: "border-l-amber-500" },
  buck: { dot: "bg-parc-500", edge: "border-l-parc-500" },
  saw: { dot: "bg-accent-500", edge: "border-l-accent-500" },
} as const;
type Stage = keyof typeof STAGE;

const ICON = { width: 18, height: 18 } as const;

/**
 * Carte du parc : titre, deux chiffres, le détail, puis un pied (le plus
 * ancien, ce mois). Le titre porte le lien ; son pseudo-élément couvre la
 * carte, qui se clique partout sans que le lecteur d'écran la lise d'une
 * traite.
 */
function ParcCard({
  to,
  icon,
  title,
  subtitle,
  stage,
  className = "",
  children,
}: {
  /** Absent : le compte n'a pas accès à la page, la carte reste une lecture. */
  to?: string;
  icon: ReactNode;
  title: string;
  subtitle: string;
  /** Liseré gauche à la teinte de l'étape. */
  stage?: Stage;
  className?: string;
  children: ReactNode;
}) {
  return (
    <article
      className={`group relative flex min-w-0 flex-col rounded-xl bg-white p-5 shadow-card transition-shadow duration-200 ease-out ${
        to ? "hover:shadow-card-hover" : ""
      } ${stage ? `border-l-[3px] ${STAGE[stage].edge}` : ""} ${className}`}
    >
      <div className="flex items-start gap-3">
        <span className="mt-0.5 shrink-0 text-brand-600">{icon}</span>
        <div className="min-w-0 flex-1">
          <h3 className="truncate font-semibold text-brand-900">
            {to ? (
              <Link
                to={to}
                className="after:absolute after:inset-0 after:rounded-xl focus-visible:outline-none focus-visible:after:outline focus-visible:after:outline-2 focus-visible:after:outline-offset-2 focus-visible:after:outline-accent-500"
              >
                {title}
              </Link>
            ) : (
              title
            )}
          </h3>
          <p className="truncate text-sm text-brand-500">{subtitle}</p>
        </div>
        {to && (
          <IconArrowRight
            width={16}
            height={16}
            className="mt-1 shrink-0 text-brand-500 transition-transform duration-150 ease-out group-hover:translate-x-0.5 motion-reduce:transition-none"
          />
        )}
      </div>
      {children}
    </article>
  );
}

/** Les deux chiffres de tête, séparés d'un filet. */
function Figures({ children }: { children: ReactNode }) {
  return <div className="mt-5 grid grid-cols-2 gap-4">{children}</div>;
}

function Figure({
  value,
  unit,
  label,
  alert = false,
  tone,
  divided = false,
}: {
  value: ReactNode;
  unit?: string;
  label: ReactNode;
  /** Chiffre en ambre : des camions attendent leur première mesure. */
  alert?: boolean;
  /** Couleur du chiffre, à la place de l'encre pleine. */
  tone?: string;
  /** Second chiffre : filet à gauche. */
  divided?: boolean;
}) {
  return (
    <div className={`min-w-0 ${divided ? "border-l border-brand-100 pl-4" : ""}`}>
      <div className="flex items-baseline gap-1.5 whitespace-nowrap">
        <span
          className={`text-2xl font-semibold leading-none tracking-tight tabular-nums ${
            tone ?? (alert ? "text-amber-700" : "text-brand-900")
          }`}
        >
          {typeof value === "number" ? fmtInt(value) : value}
        </span>
        {unit && <span className="text-sm text-brand-500">{unit}</span>}
      </div>
      <div className="mt-1.5 truncate text-sm text-brand-500">{label}</div>
    </div>
  );
}

function DetailRows({ children }: { children: ReactNode }) {
  return <ul className="mt-4 space-y-1.5 text-sm">{children}</ul>;
}

/** Ligne de détail : pastille éventuelle, libellé, chiffre (et son complément). */
function DetailRow({
  dot,
  label,
  value,
  sub,
  tone,
}: {
  dot?: Stage;
  label: ReactNode;
  value: ReactNode;
  sub?: ReactNode;
  /** Couleur du chiffre ; par défaut encre pleine, ou atténuée à zéro. */
  tone?: string;
}) {
  const zero = value === 0;
  return (
    <li className="flex items-baseline justify-between gap-3">
      <span className="flex min-w-0 items-center gap-2 text-brand-700">
        {dot && <span aria-hidden className={`size-2 shrink-0 rounded-full ${STAGE[dot].dot}`} />}
        <span className="truncate">{label}</span>
      </span>
      <span className="shrink-0 tabular-nums">
        <span className={`font-medium ${tone ?? (zero ? "text-brand-500" : "text-brand-900")}`}>
          {typeof value === "number" ? fmtInt(value) : value}
        </span>
        {sub && <span className="text-brand-500"> · {sub}</span>}
      </span>
    </li>
  );
}

/** Phrase à la place du détail quand l'étape est vide. */
function DetailNote({ children }: { children: ReactNode }) {
  return <p className="mt-4 text-sm text-brand-600">{children}</p>;
}

/** Pied de carte, collé en bas : les cartes d'une rangée s'alignent. */
function CardFoot({ children }: { children: ReactNode }) {
  return (
    <div className="mt-auto pt-4">
      <dl className="grid grid-cols-2 gap-4 border-t border-brand-100 pt-3">{children}</dl>
    </div>
  );
}

function FootItem({ label, value, hint }: { label: string; value: ReactNode; hint?: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="truncate text-xs text-brand-500">{label}</dt>
      <dd className="mt-0.5 truncate text-sm font-medium tabular-nums text-brand-900">{value}</dd>
      {/* Ligne réservée même vide : les pieds d'une rangée gardent leur filet aligné. */}
      {hint ? (
        <dd className="truncate text-xs text-brand-500">{hint}</dd>
      ) : (
        <dd aria-hidden className="text-xs">
          {" "}
        </dd>
      )}
    </div>
  );
}

const nfWeek = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 1 });

/** Camions reçus par semaine, au rythme des 30 derniers jours. */
const perWeek = (received30d: number) => (received30d / 30) * 7;

/** Temps pour recevoir `est` camions au rythme des 30 derniers jours. */
function pace(est: number, received30d: number): { value: ReactNode; unit: string } {
  const weeks = est / perWeek(received30d);
  const approx = (n: number) => (
    <>
      <span className="font-normal text-brand-500">≈ </span>
      {fmtInt(n)}
    </>
  );
  if (weeks < 1) return { value: "< 1", unit: "semaine" };
  if (weeks > 12) return { value: approx(weeks / 4.345), unit: "mois" };
  const n = Math.round(weeks);
  return { value: approx(n), unit: n > 1 ? "semaines" : "semaine" };
}

/** En brousse : camions encore attendus sur les contrats ouverts, la carte de tête. */
function ToComeCard({
  toCome,
  lines,
  received30d,
  className,
}: {
  /** undefined : quotas en chargement ; null : quotas en erreur. */
  toCome: ToCome | null | undefined;
  lines: QuotaLine[];
  received30d: number;
  className?: string;
}) {
  const can = useCan();
  const card = (children: ReactNode) => (
    <ParcCard
      to={can("contracts.view") ? "/contracts" : undefined}
      icon={<IconContract {...ICON} />}
      title="En brousse"
      subtitle="Bois attendu · quotas ouverts"
      stage="brousse"
      className={className}
    >
      {children}
    </ParcCard>
  );

  if (toCome === undefined) {
    // Quotas encore en chargement : le parc, lui, est déjà là.
    return card(
      <div aria-hidden>
        <SkeletonLine className="mt-5 h-6 w-1/3" />
        <SkeletonLine className="mt-4 w-full" />
        <SkeletonLine className="mt-2 w-2/3" />
      </div>
    );
  }
  if (toCome === null) return card(<DetailNote>Quotas indisponibles pour l'instant.</DetailNote>);

  // Même arrondi que les lignes du quota : sous un demi-camion moyen, « < 1 ».
  const estValue = (est: number | null): ReactNode =>
    est === null ? (
      "—"
    ) : est > 0 ? (
      <>
        <span className="font-normal text-brand-500">≈ </span>
        {fmtInt(est)}
      </>
    ) : (
      "< 1"
    );

  const open = lines
    .filter((l) => l.quota > 0 && l.remaining > 0)
    .sort((a, b) => b.remaining - a.remaining);
  const shown = open.slice(0, 3);
  const rest = open.length - shown.length;
  // Sous un camion restant, compter un demi-camion : « moins d'une semaine ».
  const p =
    toCome.remaining > 0 && toCome.est !== null && received30d > 0
      ? pace(Math.max(toCome.est, 0.5), received30d)
      : null;

  return card(
    <>
      <Figures>
        <Figure
          value={toCome.remaining === 0 ? 0 : estValue(toCome.est)}
          label={
            toCome.est === null
              ? toCome.contracts > 0
                ? "aucun camion mesuré"
                : "aucun quota ouvert"
              : toCome.remaining === 0
                ? "quotas atteints"
                : "camions attendus"
          }
        />
        <Figure
          value={p ? p.value : "—"}
          unit={p?.unit}
          label={p ? "au rythme actuel" : "rythme inconnu"}
          divided
        />
      </Figures>
      {open.length === 0 ? (
        <DetailNote>Plus rien à recevoir : les quotas ouverts sont atteints.</DetailNote>
      ) : (
        <DetailRows>
          {shown.map((l) => (
            <DetailRow
              key={l.c.id}
              label={
                <>
                  <span className="font-medium text-brand-900">{l.c.code}</span>
                  {l.c.forest && <span className="text-brand-500"> {l.c.forest}</span>}
                </>
              }
              // Sans camion mesuré, pas de moyenne : le reste en m³ seul.
              value={l.estRemaining === null ? fmtM3(l.remaining) : estValue(l.estRemaining)}
              sub={l.estRemaining === null ? undefined : fmtM3(l.remaining)}
            />
          ))}
          {rest > 0 && (
            <li className="text-brand-500">
              et {rest > 1 ? `${fmtInt(rest)} autres contrats` : "1 autre contrat"}
            </li>
          )}
        </DetailRows>
      )}
      <CardFoot>
        <FootItem
          label="Reste à recevoir"
          value={fmtM3(toCome.remaining)}
          hint={toCome.avg > 0 ? `${fmtM3(toCome.avg)} par camion` : "brousse"}
        />
        <FootItem
          label="Rythme d'arrivée"
          value={
            received30d > 0 ? `${nfWeek.format(perWeek(received30d))} camions/sem.` : "—"
          }
          hint={received30d > 0 ? "sur les 30 derniers jours" : "aucun camion en 30 j"}
        />
      </CardFoot>
    </>
  );
}

function OnParcCard({ parc, className }: { parc: ParcOverviewDTO; className?: string }) {
  const can = useCan();
  const total = parc.trucksOnParc;
  const stages = [
    { key: "spread", label: "Non cubés", n: parc.toSpread },
    { key: "buck", label: "À billonner", n: parc.toBuck },
    { key: "saw", label: "À scier", n: parc.toSaw },
  ] as const;
  // Le billonnage n'a plus de carte (il suit le cubage) : sa ligne ne
  // paraît que si des camions y attendent, pour que le compte tombe juste.
  const rows = stages.filter((s) => s.key !== "buck" || s.n > 0);
  const { flow } = parc;

  return (
    <ParcCard
      to={can("reception.view") ? "/reception" : undefined}
      icon={<IconTruck {...ICON} />}
      title="Camions sur parc"
      subtitle="Reçus · une étape reste à faire"
      stage="onparc"
      className={className}
    >
      <Figures>
        <Figure value={total} label={total > 1 ? "camions sur parc" : "camion sur parc"} />
        <Figure
          value={flow.receivedToday}
          label={flow.receivedToday > 1 ? "reçus aujourd'hui" : "reçu aujourd'hui"}
          divided
        />
      </Figures>
      {/* Répartition par étape ; les lignes dessous servent de légende. */}
      <div
        role="img"
        aria-label={rows.map((s) => `${s.n} ${s.label.toLowerCase()}`).join(", ")}
        className="mt-4 flex h-2 gap-0.5 overflow-hidden rounded-full bg-brand-100"
      >
        {total > 0 &&
          stages.map(
            (s) =>
              s.n > 0 && (
                <span
                  key={s.key}
                  className={STAGE[s.key].dot}
                  style={{ flexGrow: s.n, flexBasis: 0 }}
                />
              )
          )}
      </div>
      <DetailRows>
        {rows.map((s) => (
          <DetailRow
            key={s.key}
            dot={s.key}
            label={s.label}
            value={s.n}
            sub={total > 0 && s.n > 0 ? fmtPct((s.n / total) * 100, 0) : undefined}
          />
        ))}
      </DetailRows>
      <CardFoot>
        <FootItem label="Reçus ce mois" value={plural(flow.receivedMonth, "camion")} />
        <FootItem label="30 derniers jours" value={plural(flow.received30d, "camion")} />
      </CardFoot>
    </ParcCard>
  );
}

function SpreadCard({ parc, className }: { parc: ParcOverviewDTO; className?: string }) {
  const can = useCan();
  const waiting = parc.queue.filter((t) => t.stage === "A_ETALER");
  // La file arrive du plus ancien au plus récent.
  const oldest = waiting[0];
  const declared = waiting.filter((t) => t.declaredLogCount != null);
  const billes = declared.reduce((s, t) => s + (t.declaredLogCount ?? 0), 0);

  // Un contrat par ligne, le plus chargé d'abord (à égalité, l'ordre de la
  // file : le plus ancien camion passe devant). Code seul : la forêt ne tient
  // pas à côté de « 5 camions · 317 billes ».
  const byContract = new Map<
    string,
    { id: string; code: string; trucks: number; billes: number; declared: number }
  >();
  for (const t of waiting) {
    let g = byContract.get(t.contractId);
    if (!g) {
      g = { id: t.contractId, code: t.contractCode, trucks: 0, billes: 0, declared: 0 };
      byContract.set(t.contractId, g);
    }
    g.trucks += 1;
    if (t.declaredLogCount != null) {
      g.billes += t.declaredLogCount;
      g.declared += 1;
    }
  }
  const groups = [...byContract.values()].sort((a, b) => b.trucks - a.trucks);
  const shown = groups.slice(0, 3);
  const rest = groups.length - shown.length;

  return (
    <ParcCard
      to={can("etalage.view") ? "/etalage" : undefined}
      icon={<IconLogs {...ICON} />}
      title="Non cubés"
      subtitle="Reçus · pas encore cubés au parc"
      stage="spread"
      className={className}
    >
      <Figures>
        <Figure
          value={parc.toSpread}
          alert={parc.toSpread > 0}
          label={parc.toSpread > 1 ? "camions" : "camion"}
        />
        {/* Somme des bordereaux renseignés ; un B/L sans nombre n'y compte pas. */}
        <Figure value={declared.length > 0 ? billes : "—"} label="billes annoncées" divided />
      </Figures>
      {waiting.length === 0 ? (
        <DetailNote>Tout ce qui est reçu est cubé.</DetailNote>
      ) : (
        <DetailRows>
          {shown.map((g) => (
            <DetailRow
              key={g.id}
              label={<span className="font-medium text-brand-900">{g.code}</span>}
              value={plural(g.trucks, "camion")}
              sub={g.declared > 0 ? plural(g.billes, "bille") : undefined}
            />
          ))}
          {rest > 0 && (
            <li className="text-brand-500">
              et {rest > 1 ? `${fmtInt(rest)} autres contrats` : "1 autre contrat"}
            </li>
          )}
        </DetailRows>
      )}
      <CardFoot>
        <FootItem
          label="Le plus ancien"
          value={oldest ? arrivedLabel(daysSince(oldest.arrivedAt)) : "—"}
          hint={oldest ? `${truckLabel(oldest)} · ${oldest.contractCode}` : undefined}
        />
        <FootItem label="Cubés ce mois" value={plural(parc.flow.spreadMonth, "camion")} />
      </CardFoot>
    </ParcCard>
  );
}

function SawCard({ parc, className }: { parc: ParcOverviewDTO; className?: string }) {
  const can = useCan();
  const total = Number(parc.parcM3);
  const split = [
    { label: "Billons ≥ 85 cm", m3: Number(parc.parcGte85M3) },
    { label: "Billons < 85 cm", m3: Number(parc.parcLt85M3) },
  ];

  return (
    <ParcCard
      to={can("debitage.view") ? "/debitage" : undefined}
      icon={<IconSaw {...ICON} />}
      title="À scier"
      subtitle="Billons au parc · stock général"
      stage="saw"
      className={className}
    >
      <Figures>
        <Figure value={parc.toSaw} label={parc.toSaw > 1 ? "camions" : "camion"} />
        <Figure
          value={fmtDec3(total)}
          unit="m³"
          label={plural(parc.parcBillons, "billon")}
          divided
        />
      </Figures>
      {parc.toSaw === 0 ? (
        <DetailNote>Aucun billon au parc : tout est scié.</DetailNote>
      ) : (
        <DetailRows>
          {split.map((s) => (
            <DetailRow
              key={s.label}
              label={s.label}
              value={fmtM3(s.m3)}
              sub={total > 0 ? fmtPct((s.m3 / total) * 100, 0) : undefined}
            />
          ))}
        </DetailRows>
      )}
      <CardFoot>
        <FootItem
          label="Le plus ancien"
          value={parc.parcOldestArrivedAt ? arrivedLabel(daysSince(parc.parcOldestArrivedAt)) : "—"}
        />
        <FootItem
          label="Débité ce mois"
          value={fmtM3(parc.flow.sawnM3Month)}
          hint={plural(parc.flow.sawnRunsMonth, "session")}
        />
      </CardFoot>
    </ParcCard>
  );
}

// Familles de tailles du stock, comme le classeur client : le 1" à part des
// main sizes. « Autre » ne fait pas de ligne (rappel discret dessous).
const STOCK_FAMILIES = [
  { group: "MAIN", label: "Main size" },
  { group: "SIDE", label: "Side size" },
  { group: "ONE_INCH", label: "1 inch" },
] as const;

/** Volume d'un conteneur type quand aucun n'a encore été empoté (moyenne observée, déc. 2026). */
const CONTAINER_M3_FALLBACK = 24;

/**
 * Volume moyen des conteneurs déjà empotés (chargés ou partis) : le stock se
 * lit en « combien de conteneurs ». Un conteneur prévu, encore incomplet,
 * fausserait la moyenne.
 */
function avgContainerM3(list: ContainerDTO[] | undefined): number {
  let sum = 0;
  let n = 0;
  for (const c of list ?? []) {
    if (c.status !== "LOADED" && c.status !== "SHIPPED") continue;
    const v = c.items.reduce((s, i) => s + Number(i.volumeM3), 0);
    if (v <= 0) continue;
    sum += v;
    n += 1;
  }
  return n > 0 ? sum / n : CONTAINER_M3_FALLBACK;
}

/** m³ d'un conteneur type ; même clé que la page Conteneurs : le cache est partagé. */
function useContainerM3(): number {
  const containers = useQuery({
    queryKey: ["containers", "all"],
    queryFn: () => containersApi.list(),
  });
  return useMemo(() => avgContainerM3(containers.data), [containers.data]);
}

/** Conteneurs (TC) à une décimale : la plupart des tailles tiennent sous un conteneur. */
const nfTc = new Intl.NumberFormat("fr-FR", { minimumFractionDigits: 1, maximumFractionDigits: 1 });

function StockCard({ className }: { className?: string }) {
  // Même requête (même clé) que la section détaillée plus bas.
  const inventory = useQuery({
    queryKey: ["stock", "inventory"],
    queryFn: () => stockApi.sawnInventory(),
  });
  const t = useMemo(() => {
    const m3: Record<SizeGroup, number> = { MAIN: 0, SIDE: 0, ONE_INCH: 0, OTHER: 0 };
    let total = 0;
    let pieces = 0;
    let reservedM3 = 0;
    for (const r of inventory.data ?? []) {
      m3[r.sizeGroup] += Number(r.stockM3);
      total += Number(r.stockM3);
      pieces += r.stockCount;
      reservedM3 += Number(r.unitM3) * r.reservedCount;
    }
    return { m3, total, pieces, reservedM3 };
  }, [inventory.data]);

  const perContainer = useContainerM3();
  const nContainers = t.total / perContainer;

  return (
    <ParcCard
      to="/stock"
      icon={<IconBox {...ICON} />}
      title="Stock"
      subtitle="Par famille de tailles"
      className={className}
    >
      {inventory.isError ? (
        <DetailNote>Stock indisponible pour l'instant.</DetailNote>
      ) : !inventory.data ? (
        <div aria-hidden>
          <SkeletonLine className="mt-5 h-6 w-1/3" />
          <SkeletonLine className="mt-4 w-full" />
          <SkeletonLine className="mt-2 w-2/3" />
        </div>
      ) : (
        <>
          <Figures>
            <Figure value={fmtDec3(t.total)} unit="m³" label={plural(t.pieces, "pièce")} />
            <Figure
              value={
                nContainers <= 0 ? (
                  0
                ) : nContainers < 1 ? (
                  "< 1"
                ) : (
                  <>
                    <span className="font-normal text-brand-500">≈ </span>
                    {fmtInt(Math.round(nContainers))}
                  </>
                )
              }
              label="conteneurs"
              divided
            />
          </Figures>
          <DetailRows>
            {STOCK_FAMILIES.map((f) => (
              <DetailRow
                key={f.group}
                label={f.label}
                value={`${fmtDec3(t.m3[f.group])} m³`}
                sub={t.total > 0 ? fmtPct((t.m3[f.group] / t.total) * 100, 0) : undefined}
              />
            ))}
          </DetailRows>
          {Math.abs(t.m3.OTHER) >= 0.0005 && (
            <p className="mt-1.5 text-xs text-brand-500">et {fmtM3(t.m3.OTHER)} d'autres tailles</p>
          )}
          <CardFoot>
            <FootItem
              label="Réservé (conteneurs)"
              value={t.reservedM3 > 0 ? fmtM3(t.reservedM3) : "—"}
            />
            <FootItem
              label="Libre à empoter"
              value={fmtM3(t.total - t.reservedM3)}
              hint={`${nfTc.format(perContainer)} m³ par conteneur`}
            />
          </CardFoot>
        </>
      )}
    </ParcCard>
  );
}

// Cartes de même taille sur quatre colonnes. Rangée 1, le chemin du bois
// (liseré par étape) : brousse, parc, cubage, scie. Rangée 2, ce qui en
// sort et ce qui se doit : stock, finger joint, compte IBE, contrats en
// cours. Les contrats terminés descendent en rangée 3.
// Quatre colonnes dès ~1360 px (une carte garde ~20rem) ; deux en dessous.
const DASH_GRID = "grid gap-4 md:grid-cols-2 dash:grid-cols-4";

function SkeletonCards({ n }: { n: number }) {
  return (
    <>
      {Array.from({ length: n }, (_, i) => (
        <div key={i} className={`${cardCls} p-5`} aria-hidden>
          <SkeletonLine className="w-1/2" />
          <SkeletonLine className="mt-5 h-6 w-1/3" />
          <SkeletonLine className="mt-4 w-full" />
          <SkeletonLine className="mt-2 w-2/3" />
          <SkeletonLine className="mt-6 w-3/4" />
        </div>
      ))}
    </>
  );
}

/** Squelette dans une carte déjà titrée. */
function CardSkeleton() {
  return (
    <div aria-hidden>
      <SkeletonLine className="mt-5 h-6 w-1/3" />
      <SkeletonLine className="mt-4 w-full" />
      <SkeletonLine className="mt-2 w-2/3" />
    </div>
  );
}

// ── Finger joint ───────────────────────────────────────────────────────
// Panneaux et portes aboutés, stock à part des avivés. On compte des pièces
// par format ; le volume se déduit des dimensions du format.

/** Au-delà, la carte dépasserait ses voisines : le détail passe par famille. */
const FJ_MAX_ROWS = 4;

const FJ_FAMILIES: readonly FjFamily[] = ["PANNEAU", "PORTE"];

/** Pièces d'une seule famille (panneaux ou portes). */
function fjOfFamily(by: FjBy, family: FjFamily): FjBy {
  const out: FjBy = {};
  for (const p of FJ_PRODUCTS) if (p.family === family) out[p.code] = by[p.code] ?? 0;
  return out;
}

function FingerJointCard({ className }: { className?: string }) {
  // Mois en cours — même clé que la page Finger joint : le cache est partagé.
  const month = todayISO().slice(0, 7);
  const q = useQuery({
    queryKey: ["fingerjoint", month],
    queryFn: () => fingerJointApi.month(month),
  });
  const d = q.data;

  const t = useMemo(() => {
    if (!d) return null;
    const stock = d.current.total;
    const pieces = fjSum(stock);
    const byFormat = FJ_PRODUCTS.filter((p) => (stock[p.code] ?? 0) > 0).map((p) => ({
      key: p.code,
      label: p.label,
      pieces: stock[p.code] ?? 0,
      m3: fjM3({ [p.code]: stock[p.code] ?? 0 }),
    }));
    const byFamily = FJ_FAMILIES.map((f) => {
      const by = fjOfFamily(stock, f);
      return { key: f, label: FJ_FAMILY_LABELS[f], pieces: fjSum(by), m3: fjM3(by) };
    });
    return {
      pieces,
      m3: fjM3(stock),
      toSand: fjSum(d.current.toSand),
      rows: byFormat.length > FJ_MAX_ROWS ? byFamily : byFormat,
      produced: fjSum(d.totals.produced),
      producedM3: fjM3(d.totals.produced),
      out: fjSum(d.totals.out),
      outM3: fjM3(d.totals.out),
    };
  }, [d]);

  return (
    <ParcCard
      to="/finger-joint"
      icon={<IconFingerJoint {...ICON} />}
      title="Finger joint"
      subtitle="Panneaux et portes aboutés"
      className={className}
    >
      {q.isError ? (
        <DetailNote>Finger joint indisponible pour l'instant.</DetailNote>
      ) : !t ? (
        <CardSkeleton />
      ) : (
        <>
          <Figures>
            <Figure value={fmtDec3(t.m3)} unit="m³" label={plural(t.pieces, "pièce")} />
            <Figure value={t.toSand} label="à poncer" divided />
          </Figures>
          {t.rows.length === 0 ? (
            <DetailNote>Aucune pièce en stock.</DetailNote>
          ) : (
            <DetailRows>
              {t.rows.map((r) => (
                <DetailRow key={r.key} label={r.label} value={r.pieces} sub={fmtM3(r.m3)} />
              ))}
            </DetailRows>
          )}
          <CardFoot>
            <FootItem
              label="Produit ce mois"
              value={plural(t.produced, "pièce")}
              hint={fmtM3(t.producedM3)}
            />
            <FootItem
              label="Sorti ce mois"
              value={t.out > 0 ? plural(t.out, "pièce") : "—"}
              hint={t.out > 0 ? fmtM3(t.outM3) : undefined}
            />
          </CardFoot>
        </>
      )}
    </ParcCard>
  );
}

// ── Compte IBE ─────────────────────────────────────────────────────────
// Ibrahim, payé au cubage diamètre (prix × m³ étalé Ø) et au sous-cubage
// (camions × prix) : un seul compte depuis le 2026-12-03, réglé par bons.
// Même calcul que la page Comptes : solde net, tous contrats, clôturés
// compris ; une ligne par contrat, ses deux postes nets.

const dateFr = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short", year: "numeric" });

function IbeCard() {
  const q = useQuery({ queryKey: ["expenses", "all"], queryFn: expensesApi.all });
  const acc = useMemo(() => {
    const rows = (q.data ?? []).filter(
      (r) => r.kind === "computed" && r.key !== null && accountOf(r.key) === "IBRAHIM"
    );
    const amount = rows.reduce((s, r) => s + Number(r.amount), 0);
    const paid = rows.reduce((s, r) => s + Number(r.paidAmount ?? 0), 0);
    const balance = Math.abs(amount - paid) < 1 ? 0 : amount - paid;
    const lastPaid = rows.reduce<string | null>(
      (m, r) => (r.paidAt && (!m || r.paidAt > m) ? r.paidAt : m),
      null
    );
    // Solde net par contrat (cubage + sous-cubage). Les restes d'arrondi
    // (quelques centaines de FCFA) ne font pas une ligne.
    const byContract = new Map<
      string,
      { rowId: string; contractCode: string; contractStatus: string; due: number }
    >();
    for (const r of rows) {
      const c = byContract.get(r.contractId);
      if (c) c.due += Number(r.due);
      else byContract.set(r.contractId, { ...r, due: Number(r.due) });
    }
    const open = [...byContract.values()]
      .filter((r) => Math.abs(r.due) >= 1000)
      .sort((a, b) => Math.abs(b.due) - Math.abs(a.due));
    return { rows, amount, paid, balance, lastPaid, open };
  }, [q.data]);

  const card = (children: ReactNode) => (
    <ParcCard
      to="/comptes?compte=IBRAHIM"
      icon={<IconLedger {...ICON} />}
      title="Compte IBE"
      subtitle="Cubage et sous-cubage"
    >
      {children}
    </ParcCard>
  );
  if (q.isError) return card(<DetailNote>Compte indisponible pour l'instant.</DetailNote>);
  if (!q.data) return card(<CardSkeleton />);
  if (acc.rows.length === 0) {
    return card(
      <DetailNote>Aucun cubage ni sous-cubage Ibrahim sur les contrats pour l'instant.</DetailNote>
    );
  }

  const { balance } = acc;
  const shown = acc.open.slice(0, 3);
  return card(
    <>
      <div className="mt-5">
        <Figure
          value={fmtInt(Math.abs(balance))}
          unit="FCFA"
          tone={balance > 0 ? "text-amber-700" : balance < 0 ? "text-parc-800" : undefined}
          label={balance > 0 ? "on lui doit" : balance < 0 ? "avance versée" : "à jour"}
        />
      </div>
      {shown.length > 0 && (
        <DetailRows>
          {shown.map((r) => {
            const due = r.due;
            return (
              <DetailRow
                key={r.rowId}
                label={
                  <>
                    <span className="font-medium text-brand-900">{r.contractCode}</span>
                    {r.contractStatus === "CLOSED" && <span className="text-brand-500"> clôturé</span>}
                  </>
                }
                // FCFA déjà dit au-dessus : la ligne garde la place du n° de contrat.
                value={fmtInt(Math.abs(due))}
                tone={due > 0 ? "text-amber-700" : "text-parc-800"}
                sub={due > 0 ? "à payer" : "avance"}
              />
            );
          })}
        </DetailRows>
      )}
      <CardFoot>
        <FootItem label="Dû, cubage et sous-cubage + bonus" value={fmtFcfa(acc.amount)} />
        <FootItem
          label="Payé, bons"
          value={fmtFcfa(acc.paid)}
          hint={acc.lastPaid ? `dernier le ${dateFr.format(new Date(acc.lastPaid))}` : "aucun bon"}
        />
      </CardFoot>
    </>
  );
}

// ── Contrats en cours / terminés ───────────────────────────────────────
// Ouverts seulement. Terminé = plus rien à recevoir (quota atteint, ou reste
// sous un camion) : le contrat attend sa clôture, d'où le bouton.

/** undefined : en chargement ; null : en erreur. */
type QuotaState = { lines: QuotaLine[]; closedCount: number } | null | undefined;

const ROWS_MAX = 3;

/** « et 2 contrats de plus » sous une liste coupée. */
function MoreRows({ n }: { n: number }) {
  if (n <= 0) return null;
  return <li className="text-sm text-brand-500">et {plural(n, "contrat")} de plus</li>;
}

function RunningContractsCard({ quota }: { quota: QuotaState }) {
  const can = useCan();
  const card = (children: ReactNode) => (
    <ParcCard
      to={can("contracts.view") ? "/contracts" : undefined}
      icon={<IconContract {...ICON} />}
      title="Contrats en cours"
      subtitle="Quota brousse · reste à recevoir"
    >
      {children}
    </ParcCard>
  );
  if (quota === undefined) return card(<CardSkeleton />);
  if (quota === null) return card(<DetailNote>Contrats indisponibles pour l'instant.</DetailNote>);

  const running = quota.lines.filter((l) => !isDone(l));
  const withQuota = running.filter((l) => l.quota > 0);
  const quotaM3 = withQuota.reduce((s, l) => s + l.quota, 0);
  const brousse = running.reduce((s, l) => s + l.brousse, 0);
  const trucks = running.reduce((s, l) => s + l.o.trucksEntered, 0);
  const sawn = running.reduce((s, l) => s + l.o.trucksSawn, 0);
  const pct = quotaM3 > 0 ? (withQuota.reduce((s, l) => s + l.brousse, 0) / quotaM3) * 100 : 0;

  return card(
    <>
      <Figures>
        <Figure value={running.length} label={running.length > 1 ? "contrats" : "contrat"} />
        <Figure
          value={quotaM3 > 0 ? fmtPct(pct, 0) : "—"}
          label="du quota reçu"
          divided
        />
      </Figures>
      {running.length === 0 ? (
        <DetailNote>
          {quota.lines.length === 0
            ? "Aucun contrat ouvert."
            : "Tous les contrats ouverts ont reçu leur quota."}
        </DetailNote>
      ) : (
        <ul className="mt-4 space-y-2.5">
          {running.slice(0, ROWS_MAX).map((l) => (
            <li key={l.c.id}>
              <div className="flex items-baseline justify-between gap-3 text-sm">
                <span className="truncate font-medium text-brand-900">{l.c.code}</span>
                <span className="shrink-0 tabular-nums text-brand-600">
                  {l.quota > 0 ? fmtPct(l.pct, 0) : "sans quota"}
                </span>
              </div>
              <div className="mt-1">
                <QuotaTrack pct={l.pct} label={`Quota brousse ${l.c.code}`} />
              </div>
            </li>
          ))}
          <MoreRows n={running.length - ROWS_MAX} />
        </ul>
      )}
      <CardFoot>
        <FootItem
          label="Brousse reçu"
          value={fmtM3(brousse)}
          hint={quotaM3 > 0 ? `sur ${fmtM3(quotaM3)}` : undefined}
        />
        <FootItem
          label="Camions reçus"
          value={plural(trucks, "camion")}
          hint={`${fmtInt(sawn)} scié${sawn > 1 ? "s" : ""}`}
        />
      </CardFoot>
    </>
  );
}

function DoneContractsCard({ quota }: { quota: QuotaState }) {
  const can = useCan();
  const card = (children: ReactNode) => (
    <ParcCard
      to={can("contracts.view") ? "/contracts" : undefined}
      icon={<IconCheck {...ICON} />}
      title="Contrats terminés"
      subtitle="Quota atteint · à clôturer"
    >
      {children}
    </ParcCard>
  );
  if (quota === undefined) return card(<CardSkeleton />);
  if (quota === null) return card(<DetailNote>Contrats indisponibles pour l'instant.</DetailNote>);

  const done = quota.lines.filter(isDone);
  const over = done.reduce((s, l) => s + l.over, 0);
  const brousse = done.reduce((s, l) => s + l.brousse, 0);
  const quotaM3 = done.reduce((s, l) => s + l.quota, 0);

  return card(
    <>
      <Figures>
        <Figure value={done.length} label="à clôturer" />
        <Figure
          value={quota.closedCount}
          label={quota.closedCount > 1 ? "déjà clôturés" : "déjà clôturé"}
          divided
        />
      </Figures>
      {done.length === 0 ? (
        <DetailNote>Aucun contrat terminé : tous reçoivent encore du bois.</DetailNote>
      ) : (
        <ul className="mt-3 space-y-1">
          {done.slice(0, ROWS_MAX).map((l) => (
            <li key={l.c.id} className="flex items-center justify-between gap-2 text-sm">
              <span className="min-w-0 truncate font-medium text-brand-900">{l.c.code}</span>
              <span className="flex shrink-0 items-center gap-2">
                <span
                  className={`tabular-nums ${Math.round(l.pct) > 100 ? "text-red-700" : "text-brand-600"}`}
                >
                  {fmtPct(l.pct, 0)}
                </span>
                {/* Au-dessus du lien de la carte : le bouton se clique seul. */}
                <CloseContractButton contract={l.c} className="relative" />
              </span>
            </li>
          ))}
          <MoreRows n={done.length - ROWS_MAX} />
        </ul>
      )}
      <CardFoot>
        <FootItem
          label="Brousse reçu"
          value={fmtM3(brousse)}
          hint={quotaM3 > 0 ? `sur ${fmtM3(quotaM3)}` : undefined}
        />
        <FootItem
          label="Dépassement"
          value={over > 0 ? <span className="text-red-700">{fmtM3(over)}</span> : "—"}
          hint="au-delà des quotas"
        />
      </CardFoot>
    </>
  );
}

// ── Contrats : où en est chacun ────────────────────────────────────────
// Tous les contrats, clôturés compris, en lignes groupées par état. La teinte
// de l'état ne vit que dans la pastille du groupe, les lignes restent neutres :
//  - vert  : reçoit encore du bois (ouvert, quota pas atteint) ;
//  - ambre : plus rien à recevoir, mais du bois du contrat attend au parc
//            (à cuber, à billonner ou billons à scier) ;
//  - rouge : fini, plus rien à recevoir ni à débiter.

type ContractState = "running" | "sawing" | "done";

const CONTRACT_STATE: Record<ContractState, { label: (n: number) => string; dot: string }> = {
  running: { label: () => "En cours", dot: "bg-parc-500" },
  sawing: { label: () => "Débitage restant", dot: "bg-amber-500" },
  done: { label: (n) => (n > 1 ? "Finis" : "Fini"), dot: "bg-red-600" },
};

const STATE_ORDER: Record<ContractState, number> = { running: 0, sawing: 1, done: 2 };

type ContractTile = {
  line: QuotaLine;
  state: ContractState;
  /** Camions du contrat qui ont encore une étape au parc. */
  parcTrucks: number;
  /** Billons non sciés (girth). */
  parcM3: number;
  debited: number;
};

function contractTiles(
  contracts: ContractDTO[],
  overview: ContractOverviewDTO[],
  queue: ParcQueueTruckDTO[],
  parcStock: ParcTruckDTO[]
): ContractTile[] {
  const ovById = new Map(overview.map((o) => [o.contractId, o]));
  // Un camion compte une fois, qu'il attende le cubage, le billonnage ou la scie.
  const trucksOnParc = new Map<string, Set<string>>();
  const m3OnParc = new Map<string, number>();
  const addTruck = (cid: string, tid: string) => {
    let s = trucksOnParc.get(cid);
    if (!s) trucksOnParc.set(cid, (s = new Set()));
    s.add(tid);
  };
  for (const t of queue) addTruck(t.contractId, t.truckId);
  for (const t of parcStock) {
    addTruck(t.contractId, t.truckId);
    m3OnParc.set(t.contractId, (m3OnParc.get(t.contractId) ?? 0) + Number(t.girthM3));
  }

  const tiles: ContractTile[] = [];
  for (const c of contracts) {
    const o = ovById.get(c.id);
    if (!o) continue;
    const line = quotaLine(c, o);
    const parcTrucks = trucksOnParc.get(c.id)?.size ?? 0;
    const receiving = c.status === "OPEN" && !isDone(line);
    tiles.push({
      line,
      state: receiving ? "running" : parcTrucks > 0 ? "sawing" : "done",
      parcTrucks,
      parcM3: m3OnParc.get(c.id) ?? 0,
      debited: Number(o.debitedM3),
    });
  }
  // En cours (le plus avancé d'abord), puis ce qui reste à débiter (le plus
  // chargé d'abord), puis les finis : à clôturer avant les clôturés.
  return tiles.sort((a, b) => {
    if (a.state !== b.state) return STATE_ORDER[a.state] - STATE_ORDER[b.state];
    if (a.state === "running") return b.line.pct - a.line.pct;
    if (a.state === "sawing") return b.parcTrucks - a.parcTrucks || b.parcM3 - a.parcM3;
    const closed = (t: ContractTile) => (t.line.c.status === "OPEN" ? 0 : 1);
    return closed(a) - closed(b) || b.line.c.code.localeCompare(a.line.c.code);
  });
}

/**
 * Colonnes partagées par l'en-tête et les lignes. Téléphone : le contrat et la
 * jauge sur toute la largeur, « au parc » et « débité » côte à côte dessous.
 */
const BOARD_COLS =
  "grid grid-cols-2 gap-x-4 gap-y-3 md:grid-cols-[minmax(0,5fr)_minmax(0,6fr)_minmax(0,4fr)_minmax(0,4fr)] md:items-center md:gap-x-6";

const NONE = <span className="font-normal text-brand-500">—</span>;

/** Cellule chiffrée : libellé visible sur téléphone, lu seul dès md (l'en-tête le montre). */
function BoardCell({ label, value, hint }: { label: string; value: ReactNode; hint?: ReactNode }) {
  return (
    <div className="min-w-0">
      <div className="text-xs text-brand-500 md:sr-only">{label}</div>
      <div className="mt-0.5 truncate text-sm font-medium tabular-nums text-brand-900 md:mt-0">
        {value}
      </div>
      {hint && <div className="truncate text-xs tabular-nums text-brand-500">{hint}</div>}
    </div>
  );
}

function ContractRow({ t }: { t: ContractTile }) {
  const can = useCan();
  const { c, o, quota, pct, estRemaining } = t.line;
  // Rouge quand le chiffre affiché dépasse 100 : un « 100 % » rouge ne se lit pas.
  const overShown = Math.round(pct) > 100;
  const toClose = t.state === "done" && c.status === "OPEN";
  const closed = c.status !== "OPEN";
  const sub = [c.forest, closed ? "clôturé" : null].filter(Boolean).join(" · ");
  const received =
    t.state === "running" && estRemaining
      ? `${plural(o.trucksEntered, "camion")} · ≈ ${fmtInt(estRemaining)} à venir`
      : plural(o.trucksEntered, "camion");

  const cells = (
    <div className={`min-w-0 flex-1 ${BOARD_COLS}`}>
      <div className="col-span-2 min-w-0 md:col-span-1">
        <div className="truncate font-medium text-brand-900">{c.code}</div>
        {/* Le badge suit la forêt : à côté du code, il le coupait dès 820 px. */}
        {(sub || toClose) && (
          <div className="flex min-w-0 items-center gap-2 text-sm text-brand-500">
            {sub && <span className="truncate">{sub}</span>}
            {toClose && (
              <Badge tone="accent" className="shrink-0">
                À clôturer
              </Badge>
            )}
          </div>
        )}
      </div>

      <div className="col-span-2 min-w-0 md:col-span-1">
        <div className="text-xs text-brand-500 md:sr-only">Quota brousse reçu</div>
        {quota > 0 ? (
          <div className="mt-1 flex items-center gap-3 md:mt-0">
            <div className="min-w-0 flex-1">
              {/* Vert tant que le contrat reçoit ; la réception close, la jauge
                  s'efface. Le dépassement se lit au pourcentage, en rouge. */}
              <QuotaTrack
                pct={pct}
                label={`Quota brousse ${c.code}`}
                fill={t.state === "running" ? "bg-parc-500" : "bg-brand-300"}
              />
            </div>
            <span
              className={`w-12 shrink-0 text-right text-sm font-medium tabular-nums ${
                overShown ? "text-red-700" : "text-brand-900"
              }`}
            >
              {fmtPct(pct, 0)}
            </span>
          </div>
        ) : (
          <div className="mt-0.5 text-sm text-brand-500 md:mt-0">Sans quota</div>
        )}
        <div className="mt-1 truncate text-xs tabular-nums text-brand-500">{received}</div>
      </div>

      <BoardCell
        label="Au parc"
        value={t.parcTrucks > 0 ? plural(t.parcTrucks, "camion") : NONE}
        // Billons pas encore sciés (girth) ; un camion à cuber n'en a pas encore.
        hint={t.parcM3 > 0 ? `${fmtM3(t.parcM3)} en billons` : undefined}
      />
      <BoardCell
        label="Débité"
        value={t.debited > 0 ? fmtM3(t.debited) : NONE}
        hint={
          o.trucksEntered > 0
            ? `${fmtInt(o.trucksSawn)} sur ${fmtInt(o.trucksEntered)} scié${o.trucksEntered > 1 ? "s" : ""}`
            : undefined
        }
      />
    </div>
  );

  const cls = "flex items-center gap-4 px-5 py-3.5";
  if (!can("contracts.view")) {
    return (
      <li className={cls}>
        {cells}
        <span aria-hidden className="w-4 shrink-0" />
      </li>
    );
  }
  return (
    <li>
      <Link
        to={`/contracts/${c.id}`}
        className={`group ${cls} transition-colors duration-150 hover:bg-brand-50 active:bg-brand-100 ${FOCUS} focus-visible:-outline-offset-2`}
      >
        {cells}
        <IconChevronRight
          width={16}
          height={16}
          strokeWidth={2}
          className="shrink-0 text-brand-500 transition-transform duration-150 ease-out group-hover:translate-x-0.5 motion-reduce:transition-none"
        />
      </Link>
    </li>
  );
}

function ContractsBoard({
  contracts,
  overview,
  queue,
  parcStock,
}: {
  contracts: ContractDTO[];
  overview: ContractOverviewDTO[];
  queue: ParcQueueTruckDTO[];
  parcStock: ParcTruckDTO[];
}) {
  const tiles = useMemo(
    () => contractTiles(contracts, overview, queue, parcStock),
    [contracts, overview, queue, parcStock]
  );
  if (tiles.length === 0) return <EmptyState>Aucun contrat pour l'instant.</EmptyState>;
  const groups = (Object.keys(CONTRACT_STATE) as ContractState[])
    .map((s) => ({ s, rows: tiles.filter((t) => t.state === s) }))
    .filter((g) => g.rows.length > 0);

  return (
    <div className={`${cardCls} overflow-hidden`}>
      {/* En-tête de colonnes, une fois ; chaque cellule porte aussi son libellé. */}
      <div
        aria-hidden
        className="hidden items-center gap-4 border-b border-brand-100 px-5 py-2.5 text-xs text-brand-500 md:flex"
      >
        <div className={`min-w-0 flex-1 ${BOARD_COLS}`}>
          <span>Contrat</span>
          <span>Quota brousse reçu</span>
          <span>Au parc</span>
          <span>Débité</span>
        </div>
        <span className="w-4 shrink-0" />
      </div>
      {groups.map(({ s, rows }) => (
        <section
          key={s}
          aria-labelledby={`contrats-${s}`}
          className="border-t border-brand-100 first-of-type:border-t-0"
        >
          <h3
            id={`contrats-${s}`}
            className="flex items-center gap-2 border-b border-brand-100 bg-brand-50 px-5 py-2 text-sm font-medium text-brand-900"
          >
            <span aria-hidden className={`size-2 shrink-0 rounded-full ${CONTRACT_STATE[s].dot}`} />
            {CONTRACT_STATE[s].label(rows.length)}
            <span className="font-normal tabular-nums text-brand-500">{fmtInt(rows.length)}</span>
          </h3>
          <ul className="divide-y divide-brand-100">
            {rows.map((t) => (
              <ContractRow key={t.line.c.id} t={t} />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

// ── File du parc ───────────────────────────────────────────────────────

const QUEUE_MAX = 6;

function QueueRow({ t }: { t: ParcQueueTruckDTO }) {
  const can = useCan();
  const label = truckLabel(t);
  // Colonne étroite : le contrat et le nombre de billes annoncé, pas l'immat
  // (le libellé identifie déjà le voyage, la fiche camion a le reste).
  const meta = [t.contractCode, t.declaredLogCount ? plural(t.declaredLogCount, "bille") : null]
    .filter(Boolean)
    .join(" · ");
  const days = daysSince(t.arrivedAt);
  const body = (
    <>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="truncate font-medium text-brand-900">{label}</span>
          <Badge tone={t.stage === "A_ETALER" ? "amber" : "parc"} className="shrink-0">
            {t.stage === "A_ETALER" ? "À cuber" : "À billonner"}
          </Badge>
        </div>
        <div className="mt-0.5 truncate text-sm text-brand-500">{meta}</div>
      </div>
      <span className="shrink-0 text-sm tabular-nums text-brand-600">{sinceLabel(days)}</span>
    </>
  );
  const cls = "flex min-h-touch items-center gap-3 px-4 py-3";
  // Sans accès à l'étalage, la fiche camion reste lisible par tous les postes.
  const to = can("etalage.view") ? `/etalage?truck=${t.truckId}` : `/trucks/${t.truckId}`;
  return (
    <Link
      to={to}
      // L'étalage travaille par contrat : il doit s'ouvrir sur celui du camion.
      onClick={() => can("etalage.view") && rememberSelectedContract(t.contractId)}
      className={`group ${cls} transition-colors duration-150 hover:bg-brand-50 active:bg-brand-100 ${FOCUS} focus-visible:-outline-offset-2`}
    >
      {body}
      <IconChevronRight
        width={16}
        height={16}
        strokeWidth={2}
        className="shrink-0 text-brand-500 transition-transform duration-150 ease-out group-hover:translate-x-0.5 motion-reduce:transition-none"
      />
    </Link>
  );
}

function QueueCard({ queue }: { queue: ParcQueueTruckDTO[] }) {
  // Ce qui n'est pas encore mesuré d'abord, puis le billonnage ; dans chaque
  // groupe le plus ancien en tête (ordre de l'API).
  const sorted = useMemo(
    () => [...queue].sort((a, b) => (a.stage === b.stage ? 0 : a.stage === "A_ETALER" ? -1 : 1)),
    [queue]
  );
  if (sorted.length === 0) {
    return <EmptyState>Aucun camion n'attend le parc : tout est étalé et billonné.</EmptyState>;
  }
  const rest = sorted.length - QUEUE_MAX;
  return (
    <div className={`${cardCls} overflow-hidden`}>
      <ul className="divide-y divide-brand-100">
        {sorted.slice(0, QUEUE_MAX).map((t) => (
          <li key={t.truckId}>
            <QueueRow t={t} />
          </li>
        ))}
      </ul>
      {rest > 0 && (
        <p className="border-t border-brand-100 px-4 py-3 text-sm text-brand-600">
          {rest > 1 ? `et ${fmtInt(rest)} autres camions` : "et 1 autre camion"} dans la file de
          l'étalage
        </p>
      )}
    </div>
  );
}

// ── Quota brousse ──────────────────────────────────────────────────────

type QuotaLine = {
  c: ContractDTO;
  o: ContractOverviewDTO;
  quota: number;
  brousse: number;
  pct: number;
  remaining: number;
  over: number;
  /** Projection : camions encore nécessaires à la moyenne des arrivées. */
  estRemaining: number | null;
};

function quotaLine(c: ContractDTO, o: ContractOverviewDTO): QuotaLine {
  const quota = Number(c.quotaM3);
  const brousse = Number(o.brousseM3);
  return {
    c,
    o,
    quota,
    brousse,
    pct: quota > 0 ? (brousse / quota) * 100 : 0,
    remaining: Math.max(quota - brousse, 0),
    over: quota > 0 ? Math.max(brousse - quota, 0) : 0,
    estRemaining: o.estTrucksTotal != null ? Math.max(o.estTrucksTotal - o.trucksEntered, 0) : null,
  };
}

/** Plus rien à recevoir : quota atteint, ou reste inférieur à un camion. */
function isDone(l: QuotaLine) {
  return l.quota > 0 && (l.remaining === 0 || l.estRemaining === 0);
}

/**
 * Contrats en cours en haut, finis en bas. En cours : le plus avancé d'abord.
 * Finis : le moins avancé d'abord, les dépassements ferment la liste.
 */
function byProgress(a: QuotaLine, b: QuotaLine) {
  const done = isDone(a);
  if (done !== isDone(b)) return done ? 1 : -1;
  return done ? a.pct - b.pct : b.pct - a.pct;
}

type ToCome = {
  /** Camions encore attendus, somme des projections par contrat ; null sans moyenne. */
  est: number | null;
  /** m³ brousse restant, contrat par contrat (un dépassement ne comble pas un autre quota). */
  remaining: number;
  /** Brousse moyen par camion mesuré, tous contrats ouverts. */
  avg: number;
  /** Contrats ouverts dont le quota n'est pas atteint. */
  contracts: number;
};

/** Camions encore attendus sur l'ensemble des contrats ouverts. */
function trucksToCome(lines: QuotaLine[]): ToCome {
  const withQuota = lines.filter((l) => l.quota > 0);
  const open = withQuota.filter((l) => l.remaining > 0);
  const brousse = lines.reduce((s, l) => s + l.brousse, 0);
  const measured = lines.reduce((s, l) => s + l.o.trucksMeasured, 0);
  return {
    est: withQuota.some((l) => l.estRemaining != null)
      ? open.reduce((s, l) => s + (l.estRemaining ?? 0), 0)
      : null,
    remaining: open.reduce((s, l) => s + l.remaining, 0),
    avg: measured > 0 ? brousse / measured : 0,
    contracts: open.length,
  };
}

// ── Stock avivés par taille ────────────────────────────────────────────

type SizeRow = { key: string; label: string; m3: number; pieces: number };

function StockSection() {
  const inventory = useQuery({
    queryKey: ["stock", "inventory"],
    queryFn: () => stockApi.sawnInventory(),
  });

  // Une ligne par produit du classeur SUIVI (8" +, 6X3 B, 1 inch…), dans son
  // ordre — la même lecture que l'onglet Stock. Le total, le réservé et le
  // libre sont dans la carte « Stock » au-dessus.
  const { sizes, negatives } = useMemo(() => {
    const m = new Map<string, SizeRow>();
    let negatives = 0;
    for (const r of inventory.data ?? []) {
      if (r.stockCount < 0) negatives += 1;
      let s = m.get(r.suiviKey);
      if (!s) {
        s = { key: r.suiviKey, label: suiviColumnLabel(r.suiviKey), m3: 0, pieces: 0 };
        m.set(r.suiviKey, s);
      }
      s.m3 += Number(r.stockM3);
      s.pieces += r.stockCount;
    }
    const sizes = [...m.values()]
      .filter((s) => s.pieces !== 0 || Math.abs(s.m3) > 0.0005)
      .sort((a, b) => suiviColumnIndex(a.key) - suiviColumnIndex(b.key));
    return { sizes, negatives };
  }, [inventory.data]);

  const perContainer = useContainerM3();
  const max = Math.max(...sizes.map((s) => s.m3), 0);
  // Part de chaque taille dans le bois réellement en stock : une taille en
  // négatif ne doit pas gonfler la part des autres.
  const positiveM3 = sizes.reduce((s, r) => s + Math.max(r.m3, 0), 0);

  return (
    <section className="min-w-0">
      <SectionHeading right={<MoreLink to="/stock">Stock</MoreLink>}>Stock par taille</SectionHeading>
      {inventory.isError ? (
        <QueryError error={inventory.error} onRetry={() => inventory.refetch()}>
          Impossible de charger le stock
        </QueryError>
      ) : !inventory.data ? (
        <div className={`${cardCls} p-5`} aria-hidden>
          <SkeletonLine className="w-full" />
          <SkeletonLine className="mt-3 w-5/6" />
          <SkeletonLine className="mt-3 w-2/3" />
        </div>
      ) : sizes.length === 0 ? (
        <EmptyState>
          Aucun avivé en stock. Le débitage, le resciage et l'inventaire alimentent ce tableau.
        </EmptyState>
      ) : (
        <>
          {negatives > 0 && (
            <Notice tone="danger" className="mb-3">
              Stock négatif sur {negatives} dimension{negatives > 1 ? "s" : ""} : il sort plus de
              pièces qu'il n'en est entré. Le détail est dans la page Stock.
            </Notice>
          )}
          <div className={`${cardCls} p-5`}>
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-brand-500">
                  <th className="pb-2 pr-3 font-normal">Taille</th>
                  <th className="pb-2 font-normal" aria-hidden />
                  <th className="pb-2 pl-3 text-right font-normal">m³</th>
                  <th className="hidden pb-2 pl-4 text-right font-normal sm:table-cell">Pièces</th>
                  <th className="hidden pb-2 pl-4 text-right font-normal sm:table-cell">Part</th>
                  <th className="whitespace-nowrap pb-2 pl-4 text-right font-normal">
                    <span aria-hidden>≈ </span>TC
                  </th>
                </tr>
              </thead>
              <tbody className="tabular-nums">
                {sizes.map((s) => (
                  <tr key={s.key}>
                    <th
                      scope="row"
                      className="whitespace-nowrap py-1.5 pr-3 text-left font-medium text-brand-900"
                    >
                      {s.label}
                    </th>
                    {/* La barre double le chiffre : décorative pour le lecteur d'écran. */}
                    <td className="w-full py-1.5" aria-hidden>
                      <div className="h-2 overflow-hidden rounded-full bg-brand-100">
                        <div
                          className="h-full rounded-full bg-accent-500"
                          style={{ width: `${max > 0 ? Math.max((s.m3 / max) * 100, 0) : 0}%` }}
                        />
                      </div>
                    </td>
                    <td
                      className={`whitespace-nowrap py-1.5 pl-3 text-right font-medium ${
                        s.m3 < -0.0005 ? "text-red-700" : "text-brand-900"
                      }`}
                    >
                      {fmtDec3(s.m3)}
                    </td>
                    <td className="hidden whitespace-nowrap py-1.5 pl-4 text-right text-brand-600 sm:table-cell">
                      {fmtInt(s.pieces).replace("-", "−")}
                    </td>
                    <td className="hidden whitespace-nowrap py-1.5 pl-4 text-right text-brand-600 sm:table-cell">
                      {s.m3 > 0.0005 ? fmtPct((s.m3 / positiveM3) * 100, 0) : "—"}
                    </td>
                    {/* Combien de conteneurs remplirait la taille seule, au volume moyen. */}
                    <td className="whitespace-nowrap py-1.5 pl-4 text-right font-medium text-brand-900">
                      {s.m3 > 0.0005 ? (
                        nfTc.format(s.m3 / perContainer)
                      ) : (
                        <span className="font-normal text-brand-500">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-3 border-t border-brand-100 pt-3 text-xs text-brand-500">
              TC : conteneur de {nfTc.format(perContainer)} m³, moyenne des conteneurs déjà
              empotés.
            </p>
          </div>
        </>
      )}
    </section>
  );
}

// ── Page ───────────────────────────────────────────────────────────────

const today = new Intl.DateTimeFormat("fr-FR", {
  weekday: "long",
  day: "numeric",
  month: "long",
  year: "numeric",
});

export default function DashboardPage() {
  const can = useCan();
  const contracts = useQuery({ queryKey: ["contracts"], queryFn: contractsApi.list });
  // Une requête pour tous les contrats (voir /contracts/overview côté API).
  // Clé sous « contracts » : les invalidations existantes la rafraîchissent aussi.
  const overview = useQuery({
    queryKey: ["contracts", "overview"],
    queryFn: contractsApi.overview,
  });
  // Clé sous « trucks » : un camion reçu ou un relevé enregistré la rafraîchit
  // (invalidateTrucks).
  const parc = useQuery({ queryKey: ["trucks", "parc-overview"], queryFn: dashboardApi.parc });
  // Billons restants par camion — même clé que la page Stock.
  const parcStock = useQuery({ queryKey: ["stock", "parc"], queryFn: () => stockApi.parc() });

  const { lines, closedCount } = useMemo(() => {
    const ovById = new Map((overview.data ?? []).map((o) => [o.contractId, o]));
    const all = contracts.data ?? [];
    const lines: QuotaLine[] = [];
    for (const c of all) {
      if (c.status !== "OPEN") continue;
      const o = ovById.get(c.id);
      if (o) lines.push(quotaLine(c, o));
    }
    lines.sort(byProgress);
    return { lines, closedCount: all.filter((c) => c.status !== "OPEN").length };
  }, [contracts.data, overview.data]);

  const quotaError = contracts.isError || overview.isError;
  const quotaReady = !!contracts.data && !!overview.data;
  const toCome = quotaError ? null : quotaReady ? trucksToCome(lines) : undefined;
  const quota: QuotaState = quotaError ? null : quotaReady ? { lines, closedCount } : undefined;
  const dateLabel = today.format(new Date());

  return (
    <>
      <PageHeader
        title="Tableau de bord"
        subtitle={dateLabel.charAt(0).toUpperCase() + dateLabel.slice(1)}
        wide="dash"
      />
      <div className="mx-auto max-w-page-dash px-4 py-6 short:py-3">
        <div className={DASH_GRID}>
          {/* Rangée 1 — le chemin du bois. */}
          {parc.isError ? (
            <div className="md:col-span-2 dash:col-span-4">
              <QueryError error={parc.error} onRetry={() => parc.refetch()}>
                Impossible de charger l'état du parc
              </QueryError>
            </div>
          ) : parc.data ? (
            <>
              <ToComeCard toCome={toCome} lines={lines} received30d={parc.data.flow.received30d} />
              <OnParcCard parc={parc.data} />
              <SpreadCard parc={parc.data} />
              <SawCard parc={parc.data} />
            </>
          ) : (
            <SkeletonCards n={4} />
          )}

          {/* Rangée 2 — ce qui en sort et ce qui se doit ; les terminés en rangée 3. */}
          {can("stock.view") && <StockCard />}
          {can("fingerjoint.view") && <FingerJointCard />}
          {can("finances.view") && <IbeCard />}
          <RunningContractsCard quota={quota} />
          <DoneContractsCard quota={quota} />
        </div>

        {/* Le détail : stock par taille à gauche, file du parc à droite. */}
        <div className="mt-10 grid gap-x-8 gap-y-10 lg:grid-cols-[minmax(0,1fr)_24rem]">
          {can("stock.view") && <StockSection />}

          <section className="min-w-0 lg:col-start-2">
            <SectionHeading
              right={can("etalage.view") && <MoreLink to="/etalage">Étalage</MoreLink>}
            >
              En attente au parc{parc.data ? ` · ${parc.data.queue.length}` : ""}
            </SectionHeading>
            {parc.isError ? (
              <EmptyState>File indisponible tant que l'état du parc ne se charge pas.</EmptyState>
            ) : parc.data ? (
              <QueueCard queue={parc.data.queue} />
            ) : (
              <div className={`${cardCls} space-y-4 p-4`} aria-hidden>
                <SkeletonLine className="w-2/3" />
                <SkeletonLine className="w-1/2" />
                <SkeletonLine className="w-3/4" />
              </div>
            )}
          </section>
        </div>

        {/* En bas : chaque contrat, d'une teinte par état. */}
        <section className="mt-10 min-w-0">
          <SectionHeading
            right={can("contracts.view") && <MoreLink to="/contracts">Contrats</MoreLink>}
          >
            Contrats{contracts.data ? ` · ${contracts.data.length}` : ""}
          </SectionHeading>
          {quotaError || parc.isError || parcStock.isError ? (
            <QueryError
              error={contracts.error ?? overview.error ?? parc.error ?? parcStock.error}
              onRetry={() => {
                if (contracts.isError) contracts.refetch();
                if (overview.isError) overview.refetch();
                if (parc.isError) parc.refetch();
                if (parcStock.isError) parcStock.refetch();
              }}
            >
              Impossible de charger l'état des contrats
            </QueryError>
          ) : contracts.data && overview.data && parc.data && parcStock.data ? (
            <ContractsBoard
              contracts={contracts.data}
              overview={overview.data}
              queue={parc.data.queue}
              parcStock={parcStock.data}
            />
          ) : (
            <div className={`${cardCls} p-5`} aria-hidden>
              <SkeletonLine className="w-1/2" />
              <SkeletonLine className="mt-4 w-full" />
              <SkeletonLine className="mt-2 w-2/3" />
            </div>
          )}
        </section>
      </div>
    </>
  );
}
