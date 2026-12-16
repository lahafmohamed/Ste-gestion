import { useEffect, useMemo, useRef, useState } from "react";
import type { Ref } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ExpenseRowDTO } from "@ste/shared";
import {
  AccountRail,
  AccountSheet,
  SheetHeader,
  type RailItem,
} from "../components/AccountSheet";
import {
  BonusForm,
  SoldeCell,
  TransferForm,
  accountOf,
  buildAccounts,
  clean,
  effect,
  eventText,
  fmtDate,
  partOf,
  postLabel,
  statement,
  workbookText,
  type Account,
  type ExpenseKey,
} from "../components/ExpenseAccounts";
import { PageHeader } from "../components/Layout";
import Button, { buttonCls } from "../components/ui/Button";
import Card from "../components/ui/Card";
import ConfirmDialog from "../components/ui/ConfirmDialog";
import { EmptyState, FormError, Notice, QueryError } from "../components/ui/Feedback";
import SelectField from "../components/ui/SelectField";
import { SkeletonList } from "../components/ui/Skeleton";
import { TableWrap, Td, Th } from "../components/ui/Table";
import Tabs from "../components/ui/Tabs";
import { IconArrowLeft, IconCheck, IconPlus } from "../components/icons";
import { expensesApi } from "../lib/api";
import { useCan } from "../lib/auth";
import { fmtFcfa, fmtInt } from "../lib/format";

// ── Comptes, tous contrats ──────────────────────────────────────────────
// Ce qu'on doit à chaque compte (SODEFOR, Ibrahim, Transport…) sur tous les
// contrats à la fois. Le solde d'un compte est net : une avance sur un contrat
// vient en déduction de ce qu'on lui doit sur les autres. On ne compense
// jamais deux comptes entre eux (une avance Ibrahim ne paie pas SODEFOR).
// Les dépenses ajoutées à la main n'appartiennent à aucun compte : elles ont
// leur propre ligne dans la liste. Le paiement, lui, reste sur la page Dépenses
// (bons de paiement) : les liens « Payer » y mènent, formulaire ouvert.
//
// Adresse : ?vue= (onglet) et ?compte= (compte ouvert, ou filtre de
// l'historique). L'ancien ?vue=ajoutees ouvre les dépenses ajoutées.

type View = "comptes" | "tableau" | "historique" | "avances";
const VIEW_KEYS: readonly View[] = ["comptes", "tableau", "historique", "avances"];

function isView(v: string | null): v is View {
  return VIEW_KEYS.includes(v as View);
}

/** Clé d'adresse des dépenses ajoutées, à côté des comptes (SODEFOR, IBRAHIM…). */
const EXTRA = "ajoutees";

function hrefFor(view: View, account?: string | null): string {
  const p = new URLSearchParams();
  if (view !== "comptes") p.set("vue", view);
  if (account) p.set("compte", account);
  const q = p.toString();
  return q ? `/comptes?${q}` : "/comptes";
}

const linkCls = "underline-offset-2 hover:underline";

function Count({ n }: { n: number }) {
  if (n === 0) return null;
  return (
    <span className="ml-1.5 rounded-full bg-brand-100 px-1.5 py-px text-xs tabular-nums text-brand-700">
      {n}
    </span>
  );
}

// ── Par contrat : tableau contrat × compte ──────────────────────────────

function AccountGrid({ rows, accounts }: { rows: ExpenseRowDTO[]; accounts: Account[] }) {
  const extras = rows.filter((r) => r.kind === "extra");

  // Contrats dans l'ordre de l'API (récents d'abord), et case par compte.
  const contracts = useMemo(() => {
    const m = new Map<
      string,
      { id: string; code: string; closed: boolean; byKey: Map<string, number>; extra: number | null }
    >();
    for (const r of rows) {
      let c = m.get(r.contractId);
      if (!c) {
        c = {
          id: r.contractId,
          code: r.contractCode,
          closed: r.contractStatus === "CLOSED",
          byKey: new Map(),
          extra: null,
        };
        m.set(r.contractId, c);
      }
      if (r.kind === "computed" && r.key) {
        // Un compte peut porter plusieurs postes (Ibrahim : cubage + sous-cubage).
        const id = accountOf(r.key);
        c.byKey.set(id, (c.byKey.get(id) ?? 0) + Number(r.due));
      } else c.extra = (c.extra ?? 0) + Number(r.due);
    }
    return [...m.values()];
  }, [rows]);

  const extraTotal = extras.reduce((s, r) => s + Number(r.due), 0);
  const headLink = `${linkCls} hover:text-brand-900`;

  return (
    <Card pad="none" className="px-4 py-2 sm:px-5">
      <TableWrap stickyFirstCol>
        <table className="w-full min-w-[820px] text-base">
          <thead className="text-left align-bottom text-sm text-brand-600">
            <tr>
              <Th className="py-2.5">Contrat</Th>
              {accounts.map((a) => (
                <Th key={a.key} right className="py-2.5">
                  <Link to={hrefFor("comptes", a.key)} className={headLink}>
                    {a.label}
                  </Link>
                </Th>
              ))}
              {extras.length > 0 && (
                <Th right className="py-2.5 !pr-0">
                  <Link to={hrefFor("comptes", EXTRA)} className={headLink}>
                    Dépenses ajoutées
                  </Link>
                </Th>
              )}
            </tr>
          </thead>
          <tbody>
            {contracts.map((c) => (
              <tr key={c.id} className="border-t border-brand-100 align-bottom">
                <Td className="py-3 pr-4">
                  {c.closed && <span className="block text-xs text-brand-500">clôturé</span>}
                  <Link
                    to={`/contracts/${c.id}`}
                    className={`whitespace-nowrap font-medium text-brand-900 ${linkCls}`}
                  >
                    {c.code}
                  </Link>
                </Td>
                {accounts.map((a) => (
                  <Td key={a.key} num className="whitespace-nowrap py-3">
                    <SoldeCell stack v={c.byKey.has(a.key) ? clean(c.byKey.get(a.key)!) : null} />
                  </Td>
                ))}
                {extras.length > 0 && (
                  <Td num className="whitespace-nowrap py-3 !pr-0">
                    <SoldeCell stack v={c.extra === null ? null : clean(c.extra)} />
                  </Td>
                )}
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="border-t-2 border-brand-200 align-bottom [&_td>span]:font-semibold">
              <Td className="py-3 pr-4 font-semibold text-brand-900">Solde du compte</Td>
              {accounts.map((a) => (
                <Td key={a.key} num className="whitespace-nowrap py-3">
                  <SoldeCell stack v={a.balance} />
                </Td>
              ))}
              {extras.length > 0 && (
                <Td num className="whitespace-nowrap py-3 !pr-0">
                  <SoldeCell stack v={clean(extraTotal)} />
                </Td>
              )}
            </tr>
          </tfoot>
        </table>
      </TableWrap>
    </Card>
  );
}

// ── Historique (relevé) ─────────────────────────────────────────────────
// Calcul du relevé : `statement` (ExpenseAccounts). Avec « Tous », pas de
// solde courant : il mélangerait des comptes qui ne se compensent pas.

// Date, contrat, opération, montant (et le solde pour un seul compte) dès md.
// Au téléphone : contrat | montant, puis le détail sur toute la largeur.
const HISTO_ALL =
  "grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-4 " +
  "md:grid-cols-[5.5rem_11rem_minmax(0,1fr)_8rem]";
const HISTO_ONE =
  "grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-4 " +
  "md:grid-cols-[5.25rem_8.5rem_minmax(0,1fr)_6.25rem_8rem]";

function AccountHistory({
  rows,
  accounts,
  account,
  onAccount,
}: {
  rows: ExpenseRowDTO[];
  accounts: Account[];
  /** Compte filtré (adresse ?compte=) ; "" = tous. */
  account: string;
  onAccount: (key: string) => void;
}) {
  const q = useQuery({ queryKey: ["expenses", "ledger"], queryFn: expensesApi.ledger });
  const [contractId, setContractId] = useState("");

  const hasExtras = rows.some((r) => r.kind === "extra");
  const contracts = useMemo(() => {
    const seen = new Map<string, string>();
    for (const r of rows) seen.set(r.contractId, r.contractCode);
    return [...seen].map(([value, label]) => ({ value, label }));
  }, [rows]);

  if (q.isLoading) return <SkeletonList count={4} lines={2} />;
  if (q.isError || !q.data)
    return (
      <QueryError error={q.error} onRetry={() => q.refetch()}>
        Impossible de charger l'historique des comptes
      </QueryError>
    );

  const single = account !== "";
  const inAccount = (key: ExpenseKey | null) =>
    !single || (account === EXTRA ? key === null : key !== null && accountOf(key) === account);
  const events = q.data.filter(
    (e) => inAccount(e.key) && (!contractId || e.contractId === contractId)
  );

  // Relevé d'un seul compte : dû calculé du jour (hors bonus, datés à part),
  // puis solde après chaque mouvement, du plus ancien au plus récent.
  const accRows = rows.filter(
    (r) =>
      (account === EXTRA
        ? r.kind === "extra"
        : r.kind === "computed" && r.key !== null && accountOf(r.key) === account) &&
      (!contractId || r.contractId === contractId)
  );
  const { opening, amount, paid, bonus, after } = statement(accRows, events);
  const shown = [...events].reverse();
  const grid = single ? HISTO_ONE : HISTO_ALL;
  const origin = workbookText(events);

  return (
    <>
      <div className="grid gap-3 sm:flex">
        <div className="sm:w-56">
          <SelectField
            value={account}
            onChange={onAccount}
            options={[
              ...accounts.map((a) => ({ value: a.key as string, label: a.label })),
              ...(hasExtras ? [{ value: EXTRA, label: "Dépenses ajoutées" }] : []),
            ]}
            placeholder="Tous les comptes"
            aria-label="Compte"
          />
        </div>
        {contracts.length > 1 && (
          <div className="sm:w-56">
            <SelectField
              value={contractId}
              onChange={setContractId}
              options={contracts}
              placeholder="Tous les contrats"
              aria-label="Contrat"
            />
          </div>
        )}
      </div>

      {shown.length === 0 && !single ? (
        <div className="mt-4">
          <EmptyState>Aucun mouvement : ni bon de paiement, ni report, ni bonus.</EmptyState>
        </div>
      ) : (
        <Card pad="none" className="mt-4 px-4 pb-2 sm:px-5">
          <div className="hidden border-b border-brand-200 pb-2 pt-3 text-sm text-brand-600 md:block">
            <div className={grid} aria-hidden>
              <span>Date</span>
              <span>Contrat</span>
              <span>Opération</span>
              <span className="text-right">Montant</span>
              {single && <span className="text-right">Solde après</span>}
            </div>
          </div>
          <ul className="divide-y divide-brand-100">
            {shown.map((e) => {
              const eff = effect(e);
              const { title, method, note } = eventText(e);
              // Compte choisi : seul le poste reste à dire (Ibrahim), ou la dépense.
              const who = single && account !== EXTRA ? partOf(e.key) : postLabel(e.key, e.label);
              return (
                <li key={e.id} className={`${grid} py-2.5`}>
                  <span className="hidden text-sm text-brand-600 md:block">{fmtDate(e.date)}</span>
                  <span className="min-w-0">
                    <Link
                      to={`/contracts/${e.contractId}`}
                      className={`whitespace-nowrap font-medium text-brand-900 ${linkCls}`}
                    >
                      {e.contractCode}
                    </Link>
                    {who && <span className="block text-sm text-brand-600">{who}</span>}
                  </span>
                  <span className="order-last col-span-2 min-w-0 text-sm text-brand-600 md:order-none md:col-span-1 md:text-base md:text-brand-900">
                    <span className="md:hidden">{fmtDate(e.date)} · </span>
                    {title}
                    {method && ` · ${method}`}
                    {note && <span className="block text-sm text-pretty text-brand-600">{note}</span>}
                  </span>
                  <span className="whitespace-nowrap text-right">
                    <span className="font-medium text-brand-900">
                      {eff > 0 ? "+" : "−"}
                      {fmtInt(Math.abs(eff))}
                    </span>
                    {single && (
                      <span className="block text-sm md:hidden">
                        <SoldeCell v={after.get(e.id)!} />
                      </span>
                    )}
                  </span>
                  {single && (
                    <span className="hidden text-right md:block">
                      <SoldeCell v={after.get(e.id)!} />
                    </span>
                  )}
                </li>
              );
            })}
            {single && (
              <li className={`${grid} py-2.5`}>
                <span className="hidden text-sm text-brand-600 md:block">À ce jour</span>
                <span className="min-w-0 font-medium text-brand-900 md:col-span-2">
                  Dû calculé{bonus > 0 ? ", hors bonus" : ""}
                  <span className="block text-sm font-normal text-pretty text-brand-600">
                    {account === EXTRA
                      ? "Total des dépenses ajoutées"
                      : "Quantités réalisées × prix de la fiche, recalculé chaque jour"}
                  </span>
                </span>
                <span className="whitespace-nowrap text-right font-medium text-brand-900">
                  {fmtInt(opening)}
                </span>
                <span className="hidden text-right md:block">
                  <SoldeCell v={opening} />
                </span>
              </li>
            )}
          </ul>
        </Card>
      )}
      {(single || origin) && (
        <p className="mt-3 text-sm text-brand-600">
          {single && `Payé ${fmtInt(paid)} sur ${fmtFcfa(amount)}.`}
          {single && origin && " "}
          {origin && `${origin}.`}
        </p>
      )}
    </>
  );
}

// ── Dépenses ajoutées à payer ───────────────────────────────────────────

/** Marque d'import « [Historique Numbers …] », où qu'elle soit dans la note. */
const MARK_ANYWHERE = /\s*\[Historique Numbers[^\]]*\]/g;

// Date, dépense, contrat, reste, bouton dès md ; au téléphone, dépense | reste
// puis le bouton.
const EXTRA_GRID =
  "grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 " +
  "md:grid-cols-[5.5rem_minmax(0,1fr)_8rem_7rem_4.5rem]";

function ExtrasSheet({
  rows,
  canEdit,
  historyHref,
  headingRef,
}: {
  rows: ExpenseRowDTO[];
  canEdit: boolean;
  historyHref: string;
  headingRef?: Ref<HTMLHeadingElement>;
}) {
  const extras = rows.filter((r) => r.kind === "extra");
  const due = extras.filter((r) => Number(r.due) > 0);
  const n = due.length;
  return (
    <Card pad="none">
      <SheetHeader
        headingRef={headingRef}
        title="Dépenses ajoutées"
        subtitle="Saisies à la main sur la fiche d'un contrat"
        balance={due.reduce((s, r) => s + Number(r.due), 0)}
        owedLabel={`Reste à payer sur ${n} dépense${n > 1 ? "s" : ""}`}
        amount={extras.reduce((s, r) => s + Number(r.amount), 0)}
        paid={extras.reduce((s, r) => s + Number(r.paidAmount ?? 0), 0)}
        right={
          <Link to={historyHref} className={buttonCls("secondary", "sm", "shrink-0")}>
            Historique
          </Link>
        }
      />
      {n > 0 && (
        <>
          <div className="hidden border-t border-brand-100 px-5 pb-2 pt-3 text-sm text-brand-600 md:block">
            <div className={EXTRA_GRID} aria-hidden>
              <span>Date</span>
              <span>Dépense</span>
              <span>Contrat</span>
              <span className="text-right">Reste</span>
            </div>
          </div>
          <ul className="divide-y divide-brand-100 border-t border-brand-100">
            {due.map((r) => {
              const detail = r.detail?.replace(MARK_ANYWHERE, "").trim() || null;
              const contract = (
                <Link
                  to={`/contracts/${r.contractId}`}
                  className={`whitespace-nowrap text-brand-900 ${linkCls}`}
                >
                  {r.contractCode}
                </Link>
              );
              return (
                <li key={r.rowId} className={`${EXTRA_GRID} px-4 py-2.5 sm:px-5`}>
                  <span className="hidden text-sm text-brand-600 md:block">
                    {r.date && fmtDate(r.date)}
                  </span>
                  <span className="min-w-0">
                    <span className="block font-medium text-brand-900 first-letter:uppercase">
                      {r.label}
                    </span>
                    <span className="block text-sm text-brand-600 md:hidden">
                      {contract}
                      {r.date && ` · ${fmtDate(r.date)}`}
                    </span>
                    {detail && (
                      <span className="block text-sm text-pretty text-brand-600">{detail}</span>
                    )}
                  </span>
                  <span className="hidden md:block">{contract}</span>
                  <span className="text-right">
                    <SoldeCell v={Number(r.due)} />
                    {r.paidAmount && (
                      <span className="block whitespace-nowrap text-sm text-brand-600">
                        sur {fmtInt(r.amount)}
                      </span>
                    )}
                  </span>
                  {canEdit && (
                    <span className="col-span-2 text-right md:col-span-1">
                      <Link
                        to={`/depenses?payer=${r.contractId}`}
                        className={buttonCls("secondary", "sm")}
                      >
                        Payer
                      </Link>
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        </>
      )}
    </Card>
  );
}

// ── Avances et bonus ────────────────────────────────────────────────────
// Une avance = payé au-delà du dû sur un contrat. Seul le patron sait si
// c'est un bonus, une avance à reporter, ou à laisser se résorber : on ne
// la requalifie jamais d'office (voir mémoire « bonus et avance Ibrahim »).

function AdvancesAndBonuses({
  accounts,
  canEdit,
  onTransferred,
}: {
  accounts: Account[];
  canEdit: boolean;
  onTransferred: (number: string) => void;
}) {
  const qc = useQueryClient();
  // Action ouverte sur une ligne en avance : report ou bonus, une à la fois.
  const [action, setAction] = useState<{ rowId: string; kind: "transfer" | "bonus" } | null>(null);
  const [del, setDel] = useState<{ id: string; text: string } | null>(null);

  const remove = useMutation({
    mutationFn: expensesApi.removeBonus,
    onSuccess: () => qc.invalidateQueries({ queryKey: ["expenses"] }),
  });

  // Une ligne par contrat en avance. Un report reste dans son poste (cubage →
  // cubage), d'où ce qui reste dû ailleurs sur ce même poste.
  const advances = accounts.flatMap((a) =>
    a.rows
      .filter((r) => Number(r.due) < 0)
      .map((r) => {
        const targets = a.rows.filter((t) => t.key === r.key && Number(t.due) > 0);
        return {
          row: r,
          label: postLabel(r.key, a.label),
          targets,
          owedElsewhere: targets.reduce((s, t) => s + Number(t.due), 0),
        };
      })
  );
  const bonuses = accounts.flatMap((a) =>
    a.rows.flatMap((r) =>
      r.bonuses.map((b) => ({ ...b, account: postLabel(r.key, a.label), row: r }))
    )
  );
  bonuses.sort((x, y) => y.grantedAt.localeCompare(x.grantedAt));
  const bonusTotal = bonuses.reduce((s, b) => s + Number(b.amount), 0);

  function toggle(rowId: string, kind: "transfer" | "bonus") {
    setAction(action?.rowId === rowId && action.kind === kind ? null : { rowId, kind });
  }

  return (
    <>
      <h2 className="text-base font-semibold text-brand-900">Avances à qualifier</h2>
      {advances.length === 0 ? (
        <div className="mt-3">
          <EmptyState>Aucune avance : aucun contrat n'est payé au-delà de son dû.</EmptyState>
        </div>
      ) : (
        <>
          <p className="mt-1 text-sm text-pretty text-brand-600">
            Payé au-delà du dû. À voir avec le patron : bonus, report sur un autre contrat, ou
            avance à laisser se résorber.
          </p>
          <Card pad="none" className="mt-3">
            <ul className="divide-y divide-brand-100">
              {advances.map(({ row: r, label, targets, owedElsewhere }) => {
                const open = action?.rowId === r.rowId ? action.kind : null;
                return (
                  <li key={r.rowId} className="px-4 py-3 sm:px-5">
                    {/* Sous lg : contrat | avance, puis le détail, puis les boutons. */}
                    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-6 gap-y-2 lg:grid-cols-[13rem_minmax(0,1fr)_auto_auto]">
                      <div className="min-w-0">
                        <span className="flex flex-wrap items-baseline gap-x-2">
                          <Link
                            to={`/contracts/${r.contractId}`}
                            className={`whitespace-nowrap font-medium text-brand-900 ${linkCls}`}
                          >
                            {r.contractCode}
                          </Link>
                          {r.contractStatus === "CLOSED" && (
                            <span className="text-sm text-brand-500">clôturé</span>
                          )}
                        </span>
                        <span className="block text-sm text-brand-600">{label}</span>
                      </div>
                      <div className="order-last col-span-2 min-w-0 text-sm text-brand-600 lg:order-none lg:col-span-1">
                        <span className="block">
                          Payé {fmtInt(r.paidAmount ?? 0)} pour {fmtInt(r.amount)} dus
                        </span>
                        {owedElsewhere > 0 && (
                          <span className="block">
                            On lui doit {fmtInt(owedElsewhere)} sur {targets.length} autre
                            {targets.length > 1 ? "s contrats" : " contrat"}
                          </span>
                        )}
                      </div>
                      <span className="text-right">
                        <SoldeCell v={Number(r.due)} />
                      </span>
                      {canEdit && (
                        <span className="order-last col-span-2 flex flex-wrap gap-2 lg:order-none lg:col-span-1">
                          <Button
                            size="xs"
                            onClick={() => toggle(r.rowId, "bonus")}
                            aria-expanded={open === "bonus"}
                          >
                            Passer en bonus
                          </Button>
                          {targets.length > 0 && (
                            <Button
                              size="xs"
                              onClick={() => toggle(r.rowId, "transfer")}
                              aria-expanded={open === "transfer"}
                            >
                              Reporter l'avance
                            </Button>
                          )}
                        </span>
                      )}
                    </div>
                    {open === "transfer" && (
                      <TransferForm
                        label={label}
                        from={r}
                        targets={targets}
                        onCancel={() => setAction(null)}
                        onDone={(n) => {
                          setAction(null);
                          onTransferred(n);
                        }}
                      />
                    )}
                    {open === "bonus" && (
                      <BonusForm label={label} row={r} onCancel={() => setAction(null)} />
                    )}
                  </li>
                );
              })}
            </ul>
          </Card>
        </>
      )}

      <div className="mt-8 flex flex-wrap items-baseline justify-between gap-3">
        <h2 className="text-base font-semibold text-brand-900">Bonus accordés</h2>
        {bonuses.length > 0 && (
          <span className="text-sm text-brand-600">{fmtFcfa(bonusTotal)} en tout</span>
        )}
      </div>
      {remove.isError && (
        <div className="mt-3">
          <FormError>Retrait échoué : {(remove.error as Error).message}</FormError>
        </div>
      )}
      {bonuses.length === 0 ? (
        <div className="mt-3">
          <EmptyState>
            Aucun bonus. Il s'ajoute au dû d'un contrat sans changer le prix au m³ : onglet
            Comptes, ouvrir la ligne du contrat.
          </EmptyState>
        </div>
      ) : (
        <Card pad="none" className="mt-3">
          <ul className="divide-y divide-brand-100">
            {bonuses.map((b) => (
              <li
                key={b.id}
                className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2.5 sm:px-5"
              >
                <div className="min-w-0 flex-1">
                  <Link
                    to={`/contracts/${b.row.contractId}`}
                    className={`font-medium text-brand-900 ${linkCls}`}
                  >
                    {b.row.contractCode}
                  </Link>
                  <div className="text-sm text-brand-600">
                    {b.account} · {fmtDate(b.grantedAt)}
                    {b.note && ` · ${b.note}`}
                  </div>
                </div>
                <span className="whitespace-nowrap font-medium text-brand-900">
                  {fmtInt(b.amount)}
                </span>
                {canEdit && (
                  <Button
                    size="xs"
                    variant="ghost-danger"
                    disabled={remove.isPending}
                    onClick={() =>
                      setDel({
                        id: b.id,
                        text: `${b.account} · ${b.row.contractCode} — ${fmtFcfa(b.amount)}`,
                      })
                    }
                  >
                    Retirer
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </Card>
      )}

      <ConfirmDialog
        open={del !== null}
        title="Retirer ce bonus ?"
        confirmLabel="Retirer le bonus"
        pending={remove.isPending}
        onConfirm={() => {
          if (del) remove.mutate(del.id);
          setDel(null);
        }}
        onCancel={() => setDel(null)}
      >
        {del ? `${del.text}. Le dû du compte baisse d'autant ; ce qui a été payé reste payé.` : null}
      </ConfirmDialog>
    </>
  );
}

// ── Onglet Comptes : liste à gauche, compte à droite ────────────────────
// Dès lg, les deux côte à côte (le premier compte s'affiche d'office). En
// dessous, la liste puis le compte, comme deux écrans : le retour du
// navigateur ramène à la liste.

function AccountsView({
  rows,
  accounts,
  selected,
  canEdit,
  onTransferred,
}: {
  rows: ExpenseRowDTO[];
  accounts: Account[];
  /** ?compte= de l'adresse ; null = rien de choisi. */
  selected: string | null;
  canEdit: boolean;
  onTransferred: (number: string) => void;
}) {
  const extras = rows.filter((r) => r.kind === "extra");
  const extrasDue = extras.reduce((s, r) => s + Math.max(0, Number(r.due)), 0);
  const items: RailItem[] = [
    ...accounts.map((a) => ({ key: a.key as string, label: a.label, balance: a.balance })),
    ...(extras.length > 0 ? [{ key: EXTRA, label: "Dépenses ajoutées", balance: extrasDue }] : []),
  ];

  // Solde net par compte (une avance compense ce qu'on doit au même compte
  // ailleurs), jamais d'un compte à l'autre.
  const weOwe = accounts.reduce((s, a) => s + Math.max(0, a.balance), 0);
  const advances = accounts.reduce((s, a) => s + Math.max(0, -a.balance), 0);

  const explicit = items.some((i) => i.key === selected) ? selected : null;
  const current = explicit ?? items[0]?.key ?? null;
  const account = accounts.find((a) => a.key === current);

  // Sous lg, le compte prend la place de la liste : on repart du haut et le
  // focus suit (la ligne touchée vient de disparaître).
  const headingRef = useRef<HTMLHeadingElement>(null);
  const before = useRef(explicit);
  useEffect(() => {
    if (before.current === explicit) return;
    before.current = explicit;
    if (window.matchMedia("(min-width: 1024px)").matches) return;
    window.scrollTo(0, 0);
    if (explicit) headingRef.current?.focus({ preventScroll: true });
  }, [explicit]);

  return (
    <div className="lg:grid lg:grid-cols-[18rem_minmax(0,1fr)] lg:items-start lg:gap-6">
      <div
        className={`lg:sticky lg:top-[calc(theme(spacing.header)+1.25rem)] lg:block ${
          explicit ? "hidden" : ""
        }`}
      >
        <AccountRail
          items={items}
          total={weOwe + extrasDue}
          advances={advances}
          current={current}
          explicit={explicit !== null}
          hrefOf={(k) => hrefFor("comptes", k)}
        />
      </div>
      <div className={`min-w-0 lg:block ${explicit ? "" : "hidden"}`}>
        <Link
          to={hrefFor("comptes")}
          className="-mt-2 mb-1 inline-flex min-h-touch items-center gap-1.5 text-sm font-medium text-accent-700 lg:hidden"
        >
          <IconArrowLeft width={16} height={16} aria-hidden />
          Tous les comptes
        </Link>
        {account ? (
          <AccountSheet
            key={account.key}
            account={account}
            canEdit={canEdit}
            historyHref={hrefFor("historique", account.key)}
            advancesHref={hrefFor("avances")}
            onTransferred={onTransferred}
            headingRef={headingRef}
          />
        ) : (
          <ExtrasSheet
            rows={rows}
            canEdit={canEdit}
            historyHref={hrefFor("historique", EXTRA)}
            headingRef={headingRef}
          />
        )}
      </div>
    </div>
  );
}

// ── Page ────────────────────────────────────────────────────────────────

export default function ComptesPage() {
  const can = useCan();
  const canEdit = can("finances.edit");
  const [params, setParams] = useSearchParams();
  const raw = params.get("vue");
  const view: View = isView(raw) ? raw : "comptes";
  const selected = raw === "ajoutees" ? EXTRA : params.get("compte");
  const [saved, setSaved] = useState<string | null>(null);

  const q = useQuery({ queryKey: ["expenses", "all"], queryFn: expensesApi.all });
  const rows = useMemo(() => q.data ?? [], [q.data]);
  const accounts = useMemo(() => buildAccounts(rows), [rows]);

  // Le compte ouvert suit d'un onglet à l'autre (Comptes ↔ Historique).
  function go(v: View, account: string | null) {
    const p: Record<string, string> = {};
    if (v !== "comptes") p.vue = v;
    if (account) p.compte = account;
    setParams(p, { replace: true });
  }

  const nAdvanceRows = rows.filter((r) => r.kind === "computed" && Number(r.due) < 0).length;
  // Filtre de l'historique : un compte inconnu dans l'adresse = tous.
  const known =
    selected === EXTRA || accounts.some((a) => a.key === selected) ? (selected ?? "") : "";

  const tabs = [
    { key: "comptes", label: "Comptes" },
    { key: "tableau", label: "Par contrat" },
    { key: "historique", label: "Historique" },
    {
      key: "avances",
      label: (
        <>
          Avances et bonus
          <Count n={nAdvanceRows} />
        </>
      ),
    },
  ] as const;

  return (
    <>
      <PageHeader
        title="Comptes"
        subtitle="Ce qu'on doit à chaque compte, tous contrats confondus."
        right={
          canEdit ? (
            <Link to="/depenses?payer=" className={buttonCls("primary", "md")}>
              <IconPlus width={16} height={16} className="-ml-0.5" />
              Nouveau bon
            </Link>
          ) : undefined
        }
      />
      <div className="mx-auto max-w-page-wide px-4 pb-6 pt-3 tabular-nums">
        {q.isLoading ? (
          <SkeletonList count={3} lines={4} />
        ) : q.isError ? (
          <QueryError error={q.error} onRetry={() => q.refetch()}>
            Impossible de charger les comptes
          </QueryError>
        ) : accounts.length === 0 && rows.length === 0 ? (
          <EmptyState>
            Aucun compte : les postes de prix des contrats (SODEFOR, Ibrahim, transport…)
            apparaissent ici dès qu'un prix est renseigné.
          </EmptyState>
        ) : (
          <>
            <Tabs
              tabs={tabs}
              value={view}
              onChange={(v) => go(v, selected)}
              label="Vue des comptes"
            />

            <div className="mt-5">
              {saved && (
                <Notice icon={IconCheck} className="mb-4">
                  Report {saved} enregistré.{" "}
                  <Link
                    to="/depenses?vue=bons"
                    className="font-medium underline underline-offset-2 hover:text-brand-900"
                  >
                    Voir les bons
                  </Link>
                </Notice>
              )}

              {view === "comptes" ? (
                <AccountsView
                  rows={rows}
                  accounts={accounts}
                  selected={selected}
                  canEdit={canEdit}
                  onTransferred={setSaved}
                />
              ) : view === "tableau" ? (
                <AccountGrid rows={rows} accounts={accounts} />
              ) : view === "historique" ? (
                <AccountHistory
                  rows={rows}
                  accounts={accounts}
                  account={known}
                  onAccount={(k) => go("historique", k || null)}
                />
              ) : (
                <AdvancesAndBonuses
                  accounts={accounts}
                  canEdit={canEdit}
                  onTransferred={setSaved}
                />
              )}
            </div>
          </>
        )}
      </div>
    </>
  );
}
