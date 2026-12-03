import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  PAYMENT_METHOD_LABELS,
  type AccountEventDTO,
  type ExpenseRowDTO,
} from "@ste/shared";
import {
  AccountList,
  BonusForm,
  HISTO_MARK,
  SoldeCell,
  SoldeFigure,
  SoldeText,
  TransferForm,
  accountOf,
  buildAccounts,
  clean,
  effect,
  fmtDate,
  partOf,
  postLabel,
  statement,
  type Account,
  type ExpenseKey,
} from "../components/ExpenseAccounts";
import { PageHeader } from "../components/Layout";
import Badge from "../components/ui/Badge";
import Button, { buttonCls } from "../components/ui/Button";
import Card, { Kpi, KpiStrip } from "../components/ui/Card";
import Chip from "../components/ui/Chip";
import ConfirmDialog from "../components/ui/ConfirmDialog";
import { EmptyState, FormError, Notice, QueryError } from "../components/ui/Feedback";
import SelectField from "../components/ui/SelectField";
import { SkeletonList } from "../components/ui/Skeleton";
import { TableWrap, Td, Th } from "../components/ui/Table";
import Tabs from "../components/ui/Tabs";
import { IconCheck, IconPlus } from "../components/icons";
import { expensesApi } from "../lib/api";
import { useCan } from "../lib/auth";
import { fmtFcfa, fmtInt } from "../lib/format";

// ── Comptes, tous contrats ──────────────────────────────────────────────
// Ce qu'on doit à chaque compte (SODEFOR, Ibrahim, Transport…) sur tous les
// contrats à la fois. Le solde d'un compte est net : une avance sur un contrat
// vient en déduction de ce qu'on lui doit sur les autres. On ne compense
// jamais deux comptes entre eux (une avance Ibrahim ne paie pas SODEFOR).
// Les dépenses ajoutées à la main n'appartiennent à aucun compte : elles ont
// leur colonne et leur onglet. Le paiement, lui, reste sur la page Dépenses
// (bons de paiement) : les liens « Payer » y mènent, formulaire ouvert.

type View = "tableau" | "comptes" | "historique" | "ajoutees" | "avances";
const VIEW_KEYS: readonly View[] = ["tableau", "comptes", "historique", "ajoutees", "avances"];

function isView(v: string | null): v is View {
  return VIEW_KEYS.includes(v as View);
}

function Count({ n }: { n: number }) {
  if (n === 0) return null;
  return (
    <span className="ml-1.5 rounded-full bg-brand-100 px-1.5 py-px text-xs tabular-nums text-brand-700">
      {n}
    </span>
  );
}

// ── Tableau contrat × compte ────────────────────────────────────────────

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
      }
      else c.extra = (c.extra ?? 0) + Number(r.due);
    }
    return [...m.values()];
  }, [rows]);

  const extraTotal = extras.reduce((s, r) => s + Number(r.due), 0);

  return (
    <>
      <Card pad="sm">
        <TableWrap stickyFirstCol>
          <table className="w-full min-w-[760px] text-base">
            <thead className="text-left align-bottom text-sm text-brand-500">
              <tr>
                <Th>Contrat</Th>
                {accounts.map((a) => (
                  <Th key={a.key} right>
                    {a.label}
                  </Th>
                ))}
                {extras.length > 0 && (
                  <Th right className="pr-0">
                    Dépenses ajoutées
                  </Th>
                )}
              </tr>
            </thead>
            <tbody>
              {contracts.map((c) => (
                <tr key={c.id} className="border-t border-brand-100 align-top">
                  <Td className="py-2 pr-4">
                    <Link
                      to={`/contracts/${c.id}`}
                      className="whitespace-nowrap font-medium text-brand-900 underline-offset-2 hover:underline"
                    >
                      {c.code}
                    </Link>
                    {c.closed && <span className="block text-xs text-brand-500">clôturé</span>}
                  </Td>
                  {accounts.map((a) => (
                    <Td key={a.key} num className="whitespace-nowrap py-2">
                      <SoldeCell stack v={c.byKey.has(a.key) ? clean(c.byKey.get(a.key)!) : null} />
                    </Td>
                  ))}
                  {extras.length > 0 && (
                    <Td num className="whitespace-nowrap py-2 pr-0">
                      <SoldeCell stack v={c.extra === null ? null : clean(c.extra)} />
                    </Td>
                  )}
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t-2 border-brand-200 align-top font-semibold">
                <Td className="py-2 pr-4 text-brand-900">Solde du compte</Td>
                {accounts.map((a) => (
                  <Td key={a.key} num className="whitespace-nowrap py-2">
                    <SoldeCell stack v={a.balance} />
                  </Td>
                ))}
                {extras.length > 0 && (
                  <Td num className="whitespace-nowrap py-2 pr-0">
                    <SoldeCell stack v={clean(extraTotal)} />
                  </Td>
                )}
              </tr>
            </tfoot>
          </table>
        </TableWrap>
      </Card>
      <p className="mt-2 text-sm text-pretty text-brand-600">
        Soldes en FCFA. Ambre : on lui doit ; vert : avance versée. Le solde d'un compte est
        net — une avance sur un contrat vient en déduction de ce qu'on lui doit sur les autres.
      </p>
    </>
  );
}

// ── Historique (relevé) ─────────────────────────────────────────────────
// Calcul du relevé : `statement` (ExpenseAccounts). Avec « Tous », pas de
// solde courant : il mélangerait des comptes qui ne se compensent pas.

const EXTRA = "EXTRA";

function eventTitle(e: AccountEventDTO): string {
  if (e.kind === "bonus") return "Bonus accordé";
  if (e.kind === "transfer") {
    const other = e.counterpart?.contractCode ?? "un autre contrat";
    return Number(e.amount) < 0
      ? `Avance reportée vers ${other} · ${e.voucherNumber}`
      : `Avance reçue de ${other} · ${e.voucherNumber}`;
  }
  const method = e.method ? PAYMENT_METHOD_LABELS[e.method] : "";
  // Repris du classeur : la « référence » est le texte cité dans la note.
  const ref = e.reference && !HISTO_MARK.test(e.note ?? "") ? ` n° ${e.reference}` : "";
  return `Bon ${e.voucherNumber} · ${method}${ref}`;
}

function AccountHistory({ rows, accounts }: { rows: ExpenseRowDTO[]; accounts: Account[] }) {
  const q = useQuery({ queryKey: ["expenses", "ledger"], queryFn: expensesApi.ledger });
  const [account, setAccount] = useState<string>("all");
  const [contractId, setContractId] = useState("");

  const hasExtras = rows.some((r) => r.kind === "extra");
  const chips = [
    { key: "all", label: "Tous" },
    ...accounts.map((a) => ({ key: a.key, label: a.label })),
    ...(hasExtras ? [{ key: EXTRA, label: "Dépenses ajoutées" }] : []),
  ];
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

  const inAccount = (key: ExpenseKey | null) =>
    account === "all" ||
    (account === EXTRA ? key === null : key !== null && accountOf(key) === account);
  const events = q.data.filter(
    (e) => inAccount(e.key) && (!contractId || e.contractId === contractId)
  );

  // Relevé d'un seul compte : dû calculé du jour (hors bonus, datés à part),
  // puis solde après chaque mouvement, du plus ancien au plus récent.
  const single = account !== "all";
  // Compte à plusieurs postes choisi : chaque mouvement dit son poste.
  const multi = (accounts.find((a) => a.key === account)?.parts.length ?? 0) > 1;
  const accRows = rows.filter(
    (r) =>
      (account === EXTRA
        ? r.kind === "extra"
        : r.kind === "computed" && r.key !== null && accountOf(r.key) === account) &&
      (!contractId || r.contractId === contractId)
  );
  const { opening, amount, paid, bonus, after } = statement(accRows, events);
  const shown = [...events].reverse();

  return (
    <>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex flex-wrap gap-2" role="group" aria-label="Compte">
          {chips.map((c) => (
            <Chip key={c.key} selected={account === c.key} onClick={() => setAccount(c.key)}>
              {c.label}
            </Chip>
          ))}
        </div>
        {contracts.length > 1 && (
          <SelectField
            width="auto"
            value={contractId}
            onChange={setContractId}
            options={contracts}
            placeholder="Tous les contrats"
            aria-label="Contrat"
          />
        )}
      </div>

      {single && (
        <Card pad="sm" className="mt-4">
          <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
            <div className="min-w-0 text-sm tabular-nums text-brand-600">
              Dû calculé à ce jour {fmtFcfa(amount)}
              {bonus > 0 && ` (dont bonus ${fmtFcfa(bonus)})`} · payé {fmtFcfa(paid)}
            </div>
            <SoldeFigure v={amount - paid} extra={account === EXTRA} align="wrap" />
          </div>
        </Card>
      )}

      {shown.length === 0 && !single ? (
        <div className="mt-4">
          <EmptyState>Aucun mouvement : ni bon de paiement, ni report, ni bonus.</EmptyState>
        </div>
      ) : (
        <Card pad="sm" className="mt-4">
          <ul className="divide-y divide-brand-100">
            {shown.map((e) => {
              const eff = effect(e);
              const note = e.note?.replace(HISTO_MARK, "") ?? null;
              const fromWorkbook = !!e.note && HISTO_MARK.test(e.note);
              return (
                <li key={e.id} className="flex flex-wrap items-start gap-x-4 gap-y-1 py-2.5">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-baseline gap-x-2">
                      {(!single || multi) && (
                        <span className="font-medium text-brand-900">
                          {single ? partOf(e.key) : postLabel(e.key, e.label)}
                        </span>
                      )}
                      <Link
                        to={`/contracts/${e.contractId}`}
                        className={`underline-offset-2 hover:underline ${
                          single ? "font-medium text-brand-900" : "text-accent-700"
                        }`}
                      >
                        {e.contractCode}
                      </Link>
                      {e.kind === "bonus" && <Badge tone="amber">Bonus</Badge>}
                      {e.kind === "transfer" && <Badge tone="info">Report</Badge>}
                    </div>
                    <div className="text-sm tabular-nums text-brand-600">
                      {fmtDate(e.date)} · {eventTitle(e)}
                    </div>
                    {(note || fromWorkbook) && (
                      <div className="text-sm text-brand-500">
                        {fromWorkbook && "Repris du classeur Numbers"}
                        {fromWorkbook && note && " · "}
                        {note}
                      </div>
                    )}
                  </div>
                  <div className="ml-auto text-right tabular-nums">
                    <div
                      className={`whitespace-nowrap font-semibold ${
                        eff > 0 ? "text-amber-700" : "text-brand-900"
                      }`}
                    >
                      {eff > 0 ? "+" : "−"}
                      {fmtInt(Math.abs(eff))}
                    </div>
                    {single && (
                      <div className="whitespace-nowrap text-xs text-brand-600">
                        <SoldeText v={after.get(e.id)!} extra={account === EXTRA} />
                      </div>
                    )}
                  </div>
                </li>
              );
            })}
            {single && (
              <li className="flex flex-wrap items-start gap-x-4 gap-y-1 py-2.5">
                <div className="min-w-0 flex-1">
                  <div className="font-medium text-brand-900">Dû calculé à ce jour</div>
                  <div className="text-sm text-brand-600">
                    {account === EXTRA
                      ? "Total des dépenses ajoutées"
                      : "Quantités réalisées × prix de la fiche, hors bonus"}
                  </div>
                </div>
                <div className="ml-auto text-right tabular-nums">
                  <div className="whitespace-nowrap font-semibold text-amber-700">
                    +{fmtInt(opening)}
                  </div>
                  <div className="whitespace-nowrap text-xs text-brand-600">
                    <SoldeText v={opening} extra={account === EXTRA} />
                  </div>
                </div>
              </li>
            )}
          </ul>
        </Card>
      )}
      <p className="mt-2 text-sm text-pretty text-brand-600">
        Montants en FCFA, du plus récent au plus ancien. « + » augmente ce qu'on doit (bonus),
        « − » le baisse (règlement).
        {single && " Le dû n'a pas de date : il est recalculé chaque jour sur les quantités."}
      </p>
    </>
  );
}

// ── Dépenses ajoutées à payer ───────────────────────────────────────────

/** Marque d'import « [Historique Numbers …] », où qu'elle soit dans la note. */
const MARK_ANYWHERE = /\s*\[Historique Numbers[^\]]*\]/g;

function ExtrasDue({ rows, canEdit }: { rows: ExpenseRowDTO[]; canEdit: boolean }) {
  const groups = useMemo(() => {
    const m = new Map<string, ExpenseRowDTO[]>();
    for (const r of rows) {
      if (r.kind !== "extra" || !(Number(r.due) > 0)) continue;
      const g = m.get(r.contractId);
      if (g) g.push(r);
      else m.set(r.contractId, [r]);
    }
    return [...m.values()];
  }, [rows]);

  if (groups.length === 0)
    return (
      <EmptyState>
        Aucune dépense ajoutée à payer. Elles se saisissent sur la fiche du contrat, onglet
        Dépenses.
      </EmptyState>
    );

  // Une surface, un bloc par contrat (avant : un titre et une carte chacun),
  // même lecture que l'onglet Par compte.
  return (
    <Card pad="none">
      <ul className="divide-y divide-brand-100">
        {groups.map((g) => {
          const c = g[0];
          const due = g.reduce((s, r) => s + Number(r.due), 0);
          return (
            <li key={c.contractId} className="px-4 py-3.5">
              <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
                <div className="min-w-0">
                  <Link
                    to={`/contracts/${c.contractId}`}
                    className="text-base font-semibold text-brand-900 underline-offset-2 hover:underline"
                  >
                    {c.contractCode}
                  </Link>
                  {c.contractStatus === "CLOSED" && (
                    <span className="ml-2 text-sm text-brand-500">clôturé</span>
                  )}
                </div>
                <div className="flex items-end gap-3">
                  <SoldeFigure v={due} extra align="wrap" />
                  {canEdit && (
                    <Link
                      to={`/depenses?payer=${c.contractId}`}
                      className={buttonCls("secondary", "sm")}
                    >
                      Payer
                    </Link>
                  )}
                </div>
              </div>
              <ul className="mt-2 divide-y divide-brand-100 border-t border-brand-100">
                {g.map((r) => {
                  const detail = r.detail?.replace(MARK_ANYWHERE, "").trim() || null;
                  return (
                    <li key={r.rowId} className="flex flex-wrap items-start gap-x-4 gap-y-1 py-2">
                      <div className="min-w-0 flex-1">
                        <div className="text-brand-900">{r.label}</div>
                        <div className="text-sm text-pretty text-brand-600">
                          {r.date && <span className="tabular-nums">{fmtDate(r.date)}</span>}
                          {r.date && detail && " · "}
                          {detail}
                        </div>
                      </div>
                      <div className="ml-auto text-right tabular-nums">
                        <div className="whitespace-nowrap text-brand-900">{fmtInt(r.amount)}</div>
                        {r.paidAmount && (
                          <div className="whitespace-nowrap text-sm text-amber-700">
                            reste {fmtInt(r.due)}
                          </div>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </li>
          );
        })}
      </ul>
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

  const withAdvance = accounts.filter((a) => a.rows.some((r) => Number(r.due) < 0));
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
      {withAdvance.length === 0 ? (
        <div className="mt-3">
          <EmptyState>Aucune avance : aucun contrat n'est payé au-delà de son dû.</EmptyState>
        </div>
      ) : (
        <>
          <p className="mt-1 text-sm text-pretty text-brand-600">
            Payé au-delà du dû sur un contrat. À voir avec le patron : bonus, report sur un autre
            contrat, ou avance qui se résorbera quand le dû montera.
          </p>
          <ul className="mt-3 flex flex-col gap-3">
            {withAdvance.map((a) => {
              const adv = a.rows.filter((r) => Number(r.due) < 0);
              const owing = a.rows.filter((r) => Number(r.due) > 0);
              const owedElsewhere = owing.reduce((s, r) => s + Number(r.due), 0);
              const multi = a.parts.length > 1;
              return (
                <li key={a.key}>
                  <Card pad="sm">
                    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
                      <div className="min-w-0">
                        <div className="text-base font-semibold text-brand-900">{a.label}</div>
                        {owedElsewhere > 0 && (
                          <div className="text-sm tabular-nums text-brand-600">
                            on lui doit {fmtFcfa(owedElsewhere)} sur d'autres contrats
                          </div>
                        )}
                      </div>
                      <SoldeFigure v={a.balance} align="wrap" />
                    </div>
                    <ul className="mt-2 divide-y divide-brand-100 border-t border-brand-100">
                      {adv.map((r) => {
                        const open = action?.rowId === r.rowId ? action.kind : null;
                        // Un report reste dans son poste (cubage → cubage).
                        const targets = owing.filter((t) => t.key === r.key);
                        return (
                          <li key={r.rowId} className="py-2">
                            {/* Téléphone : contrat | solde, puis les boutons dessous. */}
                            <div className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-3 gap-y-2 sm:flex sm:flex-wrap sm:items-center">
                              <div className="min-w-0 sm:flex-1">
                                <div className="flex flex-wrap items-baseline gap-x-2">
                                  <Link
                                    to={`/contracts/${r.contractId}`}
                                    className="whitespace-nowrap font-medium text-brand-900 underline-offset-2 hover:underline"
                                  >
                                    {r.contractCode}
                                  </Link>
                                  {multi && (
                                    <span className="whitespace-nowrap text-brand-800">
                                      {partOf(r.key)}
                                    </span>
                                  )}
                                  {r.contractStatus === "CLOSED" && (
                                    <span className="text-sm text-brand-500">clôturé</span>
                                  )}
                                </div>
                                <div className="text-sm tabular-nums text-brand-500">
                                  <span className="whitespace-nowrap">dû {fmtFcfa(r.amount)}</span>
                                  {" · "}
                                  <span className="whitespace-nowrap">
                                    payé {fmtFcfa(r.paidAmount ?? 0)}
                                  </span>
                                </div>
                              </div>
                              <span className="tabular-nums">
                                <SoldeCell v={Number(r.due)} />
                              </span>
                              {canEdit && (
                                <span className="col-span-2 flex flex-wrap gap-2">
                                  {targets.length > 0 && (
                                    <Button
                                      size="xs"
                                      onClick={() => toggle(r.rowId, "transfer")}
                                      aria-expanded={open === "transfer"}
                                    >
                                      Reporter l'avance
                                    </Button>
                                  )}
                                  <Button
                                    size="xs"
                                    onClick={() => toggle(r.rowId, "bonus")}
                                    aria-expanded={open === "bonus"}
                                  >
                                    Passer en bonus
                                  </Button>
                                </span>
                              )}
                            </div>
                            {open === "transfer" && (
                              <TransferForm
                                label={postLabel(r.key, a.label)}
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
                              <BonusForm
                                label={postLabel(r.key, a.label)}
                                row={r}
                                onCancel={() => setAction(null)}
                              />
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  </Card>
                </li>
              );
            })}
          </ul>
        </>
      )}

      <div className="mt-8 flex flex-wrap items-baseline justify-between gap-3">
        <h2 className="text-base font-semibold text-brand-900">Bonus accordés</h2>
        {bonuses.length > 0 && (
          <span className="text-sm tabular-nums text-brand-600">{fmtFcfa(bonusTotal)} en tout</span>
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
            Aucun bonus. Un bonus s'ajoute au dû d'un compte sur un contrat, sans changer le prix
            au m³ (onglet Par compte : ouvrir le relevé d'un contrat).
          </EmptyState>
        </div>
      ) : (
        <Card pad="sm" className="mt-3">
          <ul className="divide-y divide-brand-100">
            {bonuses.map((b) => (
              <li key={b.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-baseline gap-x-2">
                    <span className="font-medium text-brand-900">{b.account}</span>
                    <Link
                      to={`/contracts/${b.row.contractId}`}
                      className="text-accent-700 underline-offset-2 hover:underline"
                    >
                      {b.row.contractCode}
                    </Link>
                  </div>
                  <div className="text-sm text-brand-500">
                    <span className="tabular-nums">{fmtDate(b.grantedAt)}</span>
                    {b.note && ` · ${b.note}`}
                  </div>
                </div>
                <span className="whitespace-nowrap font-semibold tabular-nums text-brand-900">
                  {fmtFcfa(b.amount)}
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

// ── Page ────────────────────────────────────────────────────────────────

export default function ComptesPage() {
  const can = useCan();
  const canEdit = can("finances.edit");
  const [params, setParams] = useSearchParams();
  const raw = params.get("vue");
  const view: View = isView(raw) ? raw : "tableau";
  const [saved, setSaved] = useState<string | null>(null);

  const q = useQuery({ queryKey: ["expenses", "all"], queryFn: expensesApi.all });
  const rows = useMemo(() => q.data ?? [], [q.data]);
  const accounts = useMemo(() => buildAccounts(rows), [rows]);

  function setView(v: View) {
    setParams(v === "tableau" ? {} : { vue: v }, { replace: true });
  }

  // Chiffres-clés. Comptes : solde net par compte (une avance compense ce
  // qu'on doit au même compte ailleurs), jamais d'un compte à l'autre.
  const weOwe = accounts.reduce((s, a) => s + Math.max(0, a.balance), 0);
  const advances = accounts.reduce((s, a) => s + Math.max(0, -a.balance), 0);
  const nOwe = accounts.filter((a) => a.balance > 0).length;
  const extrasDue = rows
    .filter((r) => r.kind === "extra")
    .reduce((s, r) => s + Math.max(0, Number(r.due)), 0);
  const nExtrasDue = rows.filter((r) => r.kind === "extra" && Number(r.due) > 0).length;
  const nAdvanceRows = rows.filter((r) => r.kind === "computed" && Number(r.due) < 0).length;
  const paidTotal = accounts.reduce((s, a) => s + a.paid, 0);

  const tabs = [
    { key: "tableau", label: "Tableau" },
    { key: "comptes", label: "Par compte" },
    { key: "historique", label: "Historique" },
    {
      key: "ajoutees",
      label: (
        <>
          Dépenses ajoutées
          <Count n={nExtrasDue} />
        </>
      ),
    },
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
      <div className="mx-auto max-w-page-wide px-4 py-6 short:py-3">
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

            <KpiStrip cols={4} stack late className="tabular-nums">
              <Kpi
                bare
                label="À payer en tout"
                value={fmtFcfa(weOwe + extrasDue)}
                hint="comptes et dépenses ajoutées"
              />
              <Kpi
                bare
                label="Dont comptes"
                value={fmtFcfa(weOwe)}
                hint={`${nOwe} compte${nOwe > 1 ? "s" : ""} · payé ${fmtFcfa(paidTotal)}`}
              />
              <Kpi
                bare
                label="Dont dépenses ajoutées"
                value={fmtFcfa(extrasDue)}
                hint={`${nExtrasDue} à payer`}
              />
              <Kpi
                bare
                label="Avances versées"
                value={fmtFcfa(advances)}
                hint={nAdvanceRows > 0 ? `${nAdvanceRows} à qualifier` : "aucune"}
                tone="parc"
              />
            </KpiStrip>

            <Tabs
              tabs={tabs}
              value={view}
              onChange={setView}
              label="Vue des comptes"
              className="mt-6"
            />

            <div className="mt-4">
              {view === "tableau" ? (
                <AccountGrid rows={rows} accounts={accounts} />
              ) : view === "comptes" ? (
                accounts.length === 0 ? (
                  <EmptyState>
                    Aucun compte : les postes de prix des contrats (SODEFOR, Ibrahim, transport…)
                    apparaissent ici dès qu'un prix est renseigné.
                  </EmptyState>
                ) : (
                  <AccountList accounts={accounts} canEdit={canEdit} onTransferred={setSaved} />
                )
              ) : view === "historique" ? (
                <AccountHistory rows={rows} accounts={accounts} />
              ) : view === "ajoutees" ? (
                <ExtrasDue rows={rows} canEdit={canEdit} />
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
