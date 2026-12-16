import { useState } from "react";
import type { ReactNode, Ref } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import type { AccountEventDTO, ExpenseRowDTO } from "@ste/shared";
import {
  BonusForm,
  SoldeCell,
  TransferForm,
  clean,
  effect,
  eventText,
  fmtDate,
  isQuiet,
  postLabel,
  statement,
  workbookText,
  type Account,
  type AccountPart,
} from "./ExpenseAccounts";
import Button, { buttonCls } from "./ui/Button";
import Card from "./ui/Card";
import { QueryError } from "./ui/Feedback";
import { SkeletonLine } from "./ui/Skeleton";
import { IconArrowRight, IconChevronDown, IconChevronRight } from "./icons";
import { expensesApi } from "../lib/api";
import { fmtDec3, fmtFcfa, fmtInt, fmtPct } from "../lib/format";

// ── Comptes : la liste à gauche, un compte à droite ─────────────────────
// Refonte du 2026-12-16. Avant, tous les comptes s'empilaient en accordéon et
// les contrats d'Ibrahim s'y dépliaient en 11 lignes où cubage et sous-cubage
// alternaient. Ici : un compte à la fois, un bloc par poste (le code d'un
// contrat ne se lit qu'une fois par bloc, le total du poste est sur son titre)
// et un seul niveau de dépliage, le relevé d'un contrat.
//
// Rien de tout cela n'est un <table> ni ne défile de côté : les formulaires du
// relevé ont des listes déroulantes qu'un conteneur qui défile rognerait.

const FOCUS_INSET =
  "focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 " +
  "focus-visible:outline-accent-500";

// ── Liste des comptes ───────────────────────────────────────────────────

export type RailItem = { key: string; label: string; balance: number };

/**
 * Le total, puis ce qui le compose : les lignes s'additionnent au chiffre du
 * haut (une avance nette n'y entre pas, elle est dite à part). Remplace la
 * bande de chiffres-clés, qui répétait la même somme sur trois cases.
 */
export function AccountRail({
  items,
  total,
  advances,
  current,
  explicit,
  hrefOf,
}: {
  items: RailItem[];
  total: number;
  advances: number;
  /** Compte affiché à droite. */
  current: string | null;
  /** Choisi par l'utilisateur ; sinon c'est le premier, affiché d'office dès lg. */
  explicit: boolean;
  hrefOf: (key: string) => string;
}) {
  return (
    <Card pad="none">
      <div className="px-4 pb-4 pt-4">
        <div className="text-sm text-brand-600">À payer en tout</div>
        <div className="mt-0.5 whitespace-nowrap text-2xl font-semibold tracking-tight text-brand-900">
          {fmtFcfa(total)}
        </div>
        {advances > 0 && (
          <div className="mt-1 text-sm text-parc-800">{fmtFcfa(advances)} d'avance versée</div>
        )}
      </div>
      <nav aria-label="Comptes" className="border-t border-brand-100 p-2">
        <ul className="flex flex-col gap-0.5">
          {items.map((i) => {
            const on = i.key === current;
            return (
              <li key={i.key}>
                <Link
                  to={hrefOf(i.key)}
                  aria-current={on ? "true" : undefined}
                  className={`flex min-h-touch items-center gap-3 rounded-lg px-2 py-2 transition-colors duration-150 ${FOCUS_INSET} ${
                    on
                      ? explicit
                        ? "bg-accent-100"
                        : "hover:bg-brand-50 lg:bg-accent-100"
                      : "hover:bg-brand-50 active:bg-brand-100"
                  }`}
                >
                  <span className="min-w-0 flex-1 font-medium text-brand-900">{i.label}</span>
                  <span className="text-right">
                    <SoldeCell v={i.balance} />
                  </span>
                  <IconChevronRight
                    width={16}
                    height={16}
                    aria-hidden
                    className="shrink-0 text-brand-500 lg:hidden"
                  />
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
    </Card>
  );
}

// ── En-tête d'un compte ─────────────────────────────────────────────────

/** Nom, grand solde, part déjà payée. Commun aux comptes et aux dépenses ajoutées. */
export function SheetHeader({
  title,
  subtitle,
  balance,
  owedLabel,
  amount,
  paid,
  right,
  children,
  headingRef,
}: {
  title: string;
  subtitle: string;
  balance: number;
  /** Libellé du solde quand il reste à payer. */
  owedLabel: string;
  amount: number;
  paid: number;
  right?: ReactNode;
  children?: ReactNode;
  /** Au téléphone, le compte remplace la liste : le focus y est porté. */
  headingRef?: Ref<HTMLHeadingElement>;
}) {
  const n = clean(balance);
  const share = amount > 0 ? Math.min(1, paid / amount) : 0;
  return (
    <div className="px-4 pb-5 pt-4 sm:px-5">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h2
            ref={headingRef}
            tabIndex={-1}
            className="text-title-sm font-semibold tracking-tight text-brand-900 outline-none"
          >
            {title}
          </h2>
          <p className="text-sm text-brand-600">{subtitle}</p>
        </div>
        {right}
      </div>
      <div className="mt-5 text-sm text-brand-600">
        {n > 0 ? owedLabel : n < 0 ? "Avance versée" : "Solde"}
      </div>
      <div
        className={`whitespace-nowrap text-2xl font-semibold tracking-tight sm:text-3xl ${
          n > 0 ? "text-amber-700" : n < 0 ? "text-parc-800" : "text-brand-900"
        }`}
      >
        {n === 0 ? "À jour" : fmtFcfa(Math.abs(n))}
      </div>
      {amount > 0 && (
        <>
          <div className="mt-4 h-1.5 overflow-hidden rounded-full bg-brand-100" aria-hidden>
            <div className="h-full rounded-full bg-accent-500" style={{ width: `${share * 100}%` }} />
          </div>
          <p className="mt-2 text-sm text-brand-600">
            Payé <span className="whitespace-nowrap font-medium text-brand-900">{fmtInt(paid)}</span>{" "}
            sur <span className="whitespace-nowrap font-medium text-brand-900">{fmtFcfa(amount)}</span>
            {/* Arrondi vers le bas : « 100 % » seulement quand tout est payé. */}
            {paid > 0 && ` (${fmtPct(Math.floor((paid / amount) * 100), 0)})`}
          </p>
        </>
      )}
      {children}
    </div>
  );
}

// ── Relevé d'un contrat ─────────────────────────────────────────────────
// « On lui doit tant ; payé tant le 12/10, il reste tant ; bonus… » : le dû du
// jour, puis chaque mouvement daté avec ce qui reste après lui.

/** « 4 163,997 m³ diamètre × 24 000 FCFA » ; forfait ; prix absent. */
function basisText(r: ExpenseRowDTO): string {
  const b = r.basis;
  if (!b) return "Montant de la dépense";
  if (Number(b.unitPrice) === 0) return "Prix non renseigné sur la fiche du contrat";
  if (b.quantity === null) return "Forfait de la fiche du contrat";
  return `${qtyText(r)} × ${fmtFcfa(b.unitPrice)}`;
}

/** Quantité de la ligne : « 4 163,997 m³ diamètre », « 46 camions prévus », « forfait ». */
function qtyText(r: ExpenseRowDTO): string {
  const b = r.basis;
  if (!b) return r.detail ?? "";
  if (b.quantity === null) return "forfait";
  const q = b.unit?.startsWith("camions") ? fmtInt(b.quantity) : fmtDec3(b.quantity);
  return `${q} ${b.unit ?? ""}`.trim();
}

// Date, opération, montant, reste dès md. Au téléphone : opération | montant,
// date et mode | reste, puis la note sur toute la largeur.
const STEP_GRID =
  "grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 md:grid-cols-[5.5rem_minmax(0,1fr)_7.5rem_8rem]";

function Step({
  date,
  title,
  method,
  note,
  delta,
  after,
}: {
  date: string;
  title: string;
  /** Mode de règlement, à la suite du titre (à côté de la date au téléphone). */
  method?: string | null;
  note?: string | null;
  /** Effet sur ce qu'on doit ; le dû de départ s'écrit sans signe. */
  delta: { value: number; signed: boolean };
  after: number;
}) {
  const { value, signed } = delta;
  return (
    <li className={`${STEP_GRID} items-baseline py-2.5`}>
      <span className="hidden text-sm text-brand-600 md:block">{date}</span>
      <span className="min-w-0 text-brand-900">
        {title}
        {method && <span className="hidden md:inline"> · {method}</span>}
      </span>
      <span className="whitespace-nowrap text-right font-medium text-brand-900">
        {signed && (value > 0 ? "+" : "−")}
        {fmtInt(Math.abs(value))}
      </span>
      <span className="col-start-1 min-w-0 text-sm text-brand-600 md:hidden">
        {date}
        {method && ` · ${method}`}
      </span>
      <span className="col-start-2 whitespace-nowrap text-right text-sm text-brand-600 md:col-start-4 md:row-start-1 md:text-base">
        <span className="md:sr-only">{after >= 0 && "reste "}</span>
        {clean(after) < 0 ? <SoldeCell v={after} /> : fmtInt(clean(after))}
      </span>
      {note && (
        <span className="col-span-2 col-start-1 min-w-0 text-sm text-pretty text-brand-600 md:col-span-1 md:col-start-2 md:row-start-2">
          {note}
        </span>
      )}
    </li>
  );
}

type RowAction = "transfer" | "bonus" | null;

function ContractStatement({
  row,
  label,
  events,
  targets,
  canEdit,
  onTransferred,
}: {
  row: ExpenseRowDTO;
  /** Compte (et poste) en clair, pour les formulaires. */
  label: string;
  /** Mouvements de ce poste sur ce contrat, du plus ancien au plus récent. */
  events: AccountEventDTO[];
  /** Lignes du même poste où il reste à payer : cibles d'un report d'avance. */
  targets: ExpenseRowDTO[];
  canEdit: boolean;
  onTransferred: (number: string) => void;
}) {
  // Report ou bonus en cours de saisie, un à la fois.
  const [action, setAction] = useState<RowAction>(null);
  const toggle = (a: Exclude<RowAction, null>) => setAction(action === a ? null : a);
  const { opening, bonus, after, closing } = statement([row], events);
  const advance = Number(row.due) < 0;
  const origin = workbookText(events);

  return (
    <>
      <div className="hidden pt-3 text-sm text-brand-600 md:block" aria-hidden>
        <div className={STEP_GRID}>
          <span>Date</span>
          <span>Opération</span>
          <span className="text-right">Montant</span>
          <span className="text-right">Reste</span>
        </div>
      </div>
      <ol className="divide-y divide-brand-200/70">
        <Step
          date="À ce jour"
          title={bonus > 0 ? "Dû hors bonus" : "Dû"}
          note={basisText(row)}
          delta={{ value: opening, signed: false }}
          after={opening}
        />
        {events.map((e) => {
          const { title, method, note } = eventText(e);
          return (
            <Step
              key={e.id}
              date={fmtDate(e.date)}
              title={title}
              method={method}
              note={note}
              delta={{ value: effect(e), signed: true }}
              after={after.get(e.id)!}
            />
          );
        })}
      </ol>

      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-brand-200 py-3">
        <span className="text-sm text-brand-600">
          {events.length === 0 ? "Aucun paiement sur ce contrat" : origin}
        </span>
        <div className="flex flex-wrap items-center gap-2">
          <Link
            to={`/contracts/${row.contractId}`}
            // Au téléphone, après les boutons : ils tiennent à deux sur une ligne.
            className="group order-last inline-flex min-h-touch items-center gap-1 rounded-lg px-2 text-sm font-medium text-accent-700 transition-colors sm:order-none hover:text-accent-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-500"
          >
            Fiche du contrat
            <IconArrowRight
              width={16}
              height={16}
              aria-hidden
              className="transition-transform duration-150 ease-out group-hover:translate-x-0.5"
            />
          </Link>
          {canEdit && (
            <Button size="sm" onClick={() => toggle("bonus")} aria-expanded={action === "bonus"}>
              {advance ? "Passer en bonus" : "Ajouter un bonus"}
            </Button>
          )}
          {canEdit && advance && targets.length > 0 && (
            <Button size="sm" onClick={() => toggle("transfer")} aria-expanded={action === "transfer"}>
              Reporter l'avance
            </Button>
          )}
          {canEdit && clean(closing) > 0 && (
            <Link to={`/depenses?payer=${row.contractId}`} className={buttonCls("secondary", "sm")}>
              Payer
            </Link>
          )}
        </div>
      </div>

      {action === "transfer" && (
        <TransferForm
          inset
          label={label}
          from={row}
          targets={targets}
          onCancel={() => setAction(null)}
          onDone={(n) => {
            setAction(null);
            onTransferred(n);
          }}
        />
      )}
      {action === "bonus" && (
        <BonusForm inset label={label} row={row} onCancel={() => setAction(null)} />
      )}
    </>
  );
}

// ── Contrats d'un compte ────────────────────────────────────────────────

// Contrat, dû, payé, solde, chevron dès md ; la quantité n'a sa colonne qu'à
// partir de xl (entre lg et xl la liste des comptes prend la place), sinon elle
// passe sous le code. Au téléphone : contrat | solde | chevron, puis le détail.
const ROW_GRID =
  "grid grid-cols-[minmax(0,1fr)_auto_1rem] gap-x-4 " +
  "md:grid-cols-[minmax(0,1fr)_7rem_7rem_8.5rem_1rem] " +
  "xl:grid-cols-[10.75rem_minmax(0,1fr)_6.5rem_6.5rem_8.5rem_1rem]";

function bonusOf(r: ExpenseRowDTO): number {
  return r.bonuses.reduce((s, b) => s + Number(b.amount), 0);
}

/** Titre d'un poste (Cubage, Sous-cubage) : son total, dans les colonnes. */
function PartHeading({ part }: { part: AccountPart }) {
  return (
    <div
      className={`${ROW_GRID} items-baseline border-b border-brand-200 px-4 pb-2 pt-6 font-semibold text-brand-900 sm:px-5`}
    >
      <h3>{part.label}</h3>
      <span className="hidden xl:block" />
      <span className="hidden text-right md:block">{fmtInt(part.amount)}</span>
      <span className="hidden text-right md:block">{fmtInt(part.paid)}</span>
      <span className="text-right [&>span]:font-semibold">
        <SoldeCell v={part.balance} />
      </span>
      <span className="col-span-3 text-sm font-normal text-brand-600 md:hidden">
        payé {fmtInt(part.paid)} sur {fmtInt(part.amount)}
      </span>
    </div>
  );
}

function ContractRow({
  row,
  open,
  onToggle,
  children,
}: {
  row: ExpenseRowDTO;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  const panelId = `releve-${row.contractId}-${row.key}`;
  const bonus = bonusOf(row);
  const detail = (
    <>
      {qtyText(row)}
      {bonus > 0 && <span className="block">dont bonus {fmtInt(bonus)}</span>}
    </>
  );
  // Soldé (ou presque) : la ligne s'efface devant celles où il reste à payer.
  const quiet = isQuiet(Number(row.due));
  const num = quiet ? "text-brand-500" : "text-brand-800";
  return (
    <li>
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        aria-controls={panelId}
        className={`${ROW_GRID} min-h-touch w-full items-center px-4 py-2 text-left tabular-nums transition-colors duration-150 hover:bg-brand-50 sm:px-5 ${
          open ? "bg-brand-50" : ""
        } ${FOCUS_INSET}`}
      >
        <span className="min-w-0">
          <span className="flex flex-wrap items-baseline gap-x-2">
            <span
              className={`whitespace-nowrap font-medium ${quiet ? "text-brand-700" : "text-brand-900"}`}
            >
              {row.contractCode}
            </span>
            {row.contractStatus === "CLOSED" && (
              <span className="text-sm text-brand-500">clôturé</span>
            )}
          </span>
          <span className="hidden text-sm text-brand-500 md:block xl:hidden">{detail}</span>
        </span>
        <span className="hidden min-w-0 text-sm text-brand-500 xl:block">{detail}</span>
        <span className={`hidden text-right md:block ${num}`}>
          <span className="sr-only">dû </span>
          {fmtInt(row.amount)}
        </span>
        <span className={`hidden text-right md:block ${num}`}>
          <span className="sr-only">payé </span>
          {row.paidAmount ? fmtInt(row.paidAmount) : "—"}
        </span>
        <span className="text-right">
          <span className="sr-only">solde </span>
          <SoldeCell v={Number(row.due)} />
        </span>
        <IconChevronDown
          width={16}
          height={16}
          aria-hidden
          className={`text-brand-500 transition-transform duration-150 ${open ? "rotate-180" : ""}`}
        />
        <span className="col-span-3 text-sm text-brand-500 md:hidden">
          {detail}
          <span className="block">
            payé {row.paidAmount ? fmtInt(row.paidAmount) : "0"} sur {fmtInt(row.amount)}
          </span>
        </span>
      </button>
      {open && (
        <div id={panelId} className="border-t border-brand-100 bg-brand-50 px-4 sm:px-5">
          {children}
        </div>
      )}
    </li>
  );
}

/** Un compte : son solde, puis ses contrats (un bloc par poste). */
export function AccountSheet({
  account: a,
  canEdit,
  historyHref,
  advancesHref,
  onTransferred,
  headingRef,
}: {
  account: Account;
  canEdit: boolean;
  historyHref: string;
  advancesHref: string;
  onTransferred: (number: string) => void;
  headingRef?: Ref<HTMLHeadingElement>;
}) {
  // Contrat × poste dont le relevé est déplié (rowId), un à la fois.
  const [rowOpen, setRowOpen] = useState<string | null>(null);
  // Même requête que l'onglet Historique : chargée au premier relevé ouvert,
  // rafraîchie avec ["expenses"] après un bonus ou un report.
  const ledger = useQuery({
    queryKey: ["expenses", "ledger"],
    queryFn: expensesApi.ledger,
    enabled: rowOpen !== null,
  });

  const multi = a.parts.length > 1;
  const advRows = a.rows.filter((r) => clean(Number(r.due)) < 0);
  const advTotal = advRows.reduce((s, r) => s - Number(r.due), 0);
  const contracts = `${a.contracts} contrat${a.contracts > 1 ? "s" : ""}`;

  return (
    <Card pad="none">
      <SheetHeader
        headingRef={headingRef}
        title={a.label}
        subtitle={
          multi
            ? `${a.parts.map((p, i) => (i ? p.label.toLowerCase() : p.label)).join(" et ")}, ${contracts}`
            : contracts
        }
        balance={a.balance}
        owedLabel="On lui doit"
        amount={a.amount}
        paid={a.paid}
        right={
          <Link to={historyHref} className={buttonCls("secondary", "sm", "shrink-0")}>
            Historique
          </Link>
        }
      >
        {a.balance > 0 && advRows.length > 0 && (
          <p className="mt-1 text-sm text-brand-600">
            Le solde déduit{" "}
            <Link
              to={advancesHref}
              className="font-medium text-parc-800 underline decoration-parc-300 underline-offset-2 hover:decoration-parc-800"
            >
              {fmtFcfa(advTotal)} d'avance
            </Link>{" "}
            sur {advRows.length} contrat{advRows.length > 1 ? "s" : ""}.
          </p>
        )}
      </SheetHeader>

      <div
        className={`hidden border-t border-brand-100 px-4 pt-3 text-sm text-brand-600 sm:px-5 md:block ${
          multi ? "-mb-3" : "border-b pb-2"
        }`}
        aria-hidden
      >
        <div className={ROW_GRID}>
          <span>Contrat</span>
          <span className="hidden xl:block">Quantité</span>
          <span className="text-right">Dû</span>
          <span className="text-right">Payé</span>
          <span className="text-right">Solde</span>
        </div>
      </div>

      {a.parts.map((p, i) => {
        const rows = a.rows.filter((r) => r.key === p.key);
        return (
          <section key={p.key} aria-label={multi ? p.label : undefined}>
            {multi && <PartHeading part={p} />}
            <ul
              className={`divide-y divide-brand-100 ${
                // Coins de la carte : seulement sous la toute dernière ligne.
                i === a.parts.length - 1 ? "[&>li:last-child>*:last-child]:rounded-b-xl" : ""
              } ${multi ? "" : "border-t border-brand-100 md:border-t-0"}`}
            >
              {rows.map((r) => (
                <ContractRow
                  key={r.rowId}
                  row={r}
                  open={rowOpen === r.rowId}
                  onToggle={() => setRowOpen(rowOpen === r.rowId ? null : r.rowId)}
                >
                  {ledger.isLoading ? (
                    <div className="space-y-2 py-4" aria-hidden>
                      <SkeletonLine className="w-1/2" />
                      <SkeletonLine className="w-3/4" />
                      <SkeletonLine className="w-2/3" />
                    </div>
                  ) : ledger.isError || !ledger.data ? (
                    <div className="py-3">
                      <QueryError error={ledger.error} onRetry={() => ledger.refetch()}>
                        Impossible de charger le relevé
                      </QueryError>
                    </div>
                  ) : (
                    <ContractStatement
                      row={r}
                      label={postLabel(r.key, a.label)}
                      events={ledger.data.filter(
                        (e) => e.key === r.key && e.contractId === r.contractId
                      )}
                      // Un report reste dans son poste (cubage → cubage).
                      targets={rows.filter((t) => Number(t.due) > 0)}
                      canEdit={canEdit}
                      onTransferred={onTransferred}
                    />
                  )}
                </ContractRow>
              ))}
            </ul>
          </section>
        );
      })}
    </Card>
  );
}
