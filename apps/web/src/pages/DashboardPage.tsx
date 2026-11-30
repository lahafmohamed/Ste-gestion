import { useMemo, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import {
  suiviColumnIndex,
  suiviColumnLabel,
  type ContractDTO,
  type ContractOverviewDTO,
  type ParcOverviewDTO,
  type ParcQueueTruckDTO,
  type SizeGroup,
} from "@ste/shared";
import { contractsApi, dashboardApi, expensesApi, stockApi } from "../lib/api";
import { useCan } from "../lib/auth";
import { fmtDec3, fmtFcfa, fmtInt, fmtM3, fmtPct } from "../lib/format";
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
  IconLedger,
  IconLogs,
  IconSaw,
  IconTruck,
} from "../components/icons";
import CloseContractButton from "../components/CloseContractButton";

// Tableau de bord — huit cartes en deux rangées de quatre. En haut, le
// chemin du bois : en brousse, sur parc, non cubés, à scier. En bas, ce qui
// en sort et ce qui se doit : stock d'avivés, compte IBE, contrats en cours
// et terminés (à clôturer). Dessous, le détail : stock par taille et file
// du parc. Chaque carte ouvre la page qui permet d'agir dessus.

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

/** Répartition par ancienneté (jours calendaires) : ce qui traîne d'abord. */
function ageBuckets(dates: (string | null)[]) {
  const b = { old: 0, mid: 0, recent: 0 };
  for (const d of dates) {
    if (!d) continue;
    const n = daysSince(d);
    if (n > 7) b.old += 1;
    else if (n >= 3) b.mid += 1;
    else b.recent += 1;
  }
  return b;
}

function AgeRows({ verb, dates }: { verb: string; dates: (string | null)[] }) {
  const b = ageBuckets(dates);
  return (
    <DetailRows>
      <DetailRow
        label={`${verb} il y a plus de 7 j`}
        value={b.old}
        tone={b.old > 0 ? "text-amber-700" : undefined}
      />
      <DetailRow label={`${verb} il y a 3 à 7 j`} value={b.mid} />
      <DetailRow label={`${verb} il y a moins de 3 j`} value={b.recent} />
    </DetailRows>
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
        <AgeRows verb="Arrivés" dates={waiting.map((t) => t.arrivedAt)} />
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

  return (
    <ParcCard
      to="/stock"
      icon={<IconBox {...ICON} />}
      title="Stock d'avivés"
      subtitle="Avivés · par famille de tailles"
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
            <Figure value={fmtDec3(t.total)} unit="m³" label="en stock" />
            <Figure value={t.pieces} label="pièces" divided />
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
            <FootItem label="Libre à empoter" value={fmtM3(t.total - t.reservedM3)} />
          </CardFoot>
        </>
      )}
    </ParcCard>
  );
}

// Deux rangées de quatre cartes de même taille. Rangée 1, le chemin du bois
// (liseré par étape) : brousse, parc, cubage, scie. Rangée 2, ce qui en
// sort et ce qui se doit : stock, compte IBE, contrats en cours, terminés.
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

// ── Compte IBE ─────────────────────────────────────────────────────────
// Ibrahim, payé au cubage diamètre (prix × m³ étalé Ø) : le poste IBRAHIM
// de chaque contrat, réglé par bons. Même calcul que la page Comptes :
// solde net, tous contrats, clôturés compris.

const dateFr = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short", year: "numeric" });

function IbeCard() {
  const q = useQuery({ queryKey: ["expenses", "all"], queryFn: expensesApi.all });
  const acc = useMemo(() => {
    const rows = (q.data ?? []).filter((r) => r.kind === "computed" && r.key === "IBRAHIM");
    const amount = rows.reduce((s, r) => s + Number(r.amount), 0);
    const paid = rows.reduce((s, r) => s + Number(r.paidAmount ?? 0), 0);
    const balance = Math.abs(amount - paid) < 1 ? 0 : amount - paid;
    const lastPaid = rows.reduce<string | null>(
      (m, r) => (r.paidAt && (!m || r.paidAt > m) ? r.paidAt : m),
      null
    );
    // Les restes d'arrondi (quelques centaines de FCFA) ne font pas une ligne.
    const open = rows
      .filter((r) => Math.abs(Number(r.due)) >= 1000)
      .sort((a, b) => Math.abs(Number(b.due)) - Math.abs(Number(a.due)));
    return { rows, amount, paid, balance, lastPaid, open };
  }, [q.data]);

  const card = (children: ReactNode) => (
    <ParcCard
      to="/comptes"
      icon={<IconLedger {...ICON} />}
      title="Compte IBE"
      subtitle="Ibrahim · cubage au diamètre"
    >
      {children}
    </ParcCard>
  );
  if (q.isError) return card(<DetailNote>Compte indisponible pour l'instant.</DetailNote>);
  if (!q.data) return card(<CardSkeleton />);
  if (acc.rows.length === 0) {
    return card(<DetailNote>Aucun cubage Ibrahim sur les contrats pour l'instant.</DetailNote>);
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
            const due = Number(r.due);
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
        <FootItem label="Dû, cubage × prix + bonus" value={fmtFcfa(acc.amount)} />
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
                  className={`tabular-nums ${l.pct >= 100 ? "text-red-700" : "text-brand-600"}`}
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
  // libre sont dans la carte « Stock d'avivés » au-dessus.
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
                  </tr>
                ))}
              </tbody>
            </table>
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

          {/* Rangée 2 — ce qui en sort et ce qui se doit. */}
          {can("stock.view") && <StockCard />}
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
      </div>
    </>
  );
}
