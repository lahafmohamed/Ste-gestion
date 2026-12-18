import { useMemo, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import type { ExpenseItemDTO } from "@ste/shared";
import { PageHeader } from "./Layout";
import Badge from "./ui/Badge";
import Card from "./ui/Card";
import Chip from "./ui/Chip";
import { EmptyState, QueryError } from "./ui/Feedback";
import SelectField from "./ui/SelectField";
import { SkeletonList } from "./ui/Skeleton";
import { Td, Th } from "./ui/Table";
import { fmtDate } from "./ExpenseAccounts";
import { expensesApi } from "../lib/api";
import { fmtDec3, fmtInt } from "../lib/format";

// ── Dépenses sans montants (compte Visiteur) ────────────────────────────
// Même liste que la page Dépenses du bureau — par contrat, postes calculés et
// dépenses ajoutées —, sans un seul chiffre en FCFA : l'API (/expense-items)
// ne renvoie ni montant, ni prix, ni bonus, ni note. Lecture seule.

type Filter = "due" | "paid" | "all";

const FILTERS: { key: Filter; label: string }[] = [
  { key: "due", label: "À payer" },
  { key: "paid", label: "Payées" },
  { key: "all", label: "Toutes" },
];

function isDue(r: ExpenseItemDTO): boolean {
  return r.status === "DUE" || r.status === "PARTIAL";
}

/** « 412,350 m³ de quota », « 22 camions », « forfait » ; rien pour une dépense ajoutée. */
function quantityText(r: ExpenseItemDTO): string | null {
  if (r.kind === "extra") return null;
  if (r.quantity === null) return "forfait";
  const n = r.unit?.startsWith("camions") ? fmtInt(r.quantity) : fmtDec3(r.quantity);
  return `${n} ${r.unit ?? ""}`.trim();
}

function Status({ r }: { r: ExpenseItemDTO }) {
  switch (r.status) {
    case "DUE":
      return <Badge tone="amber">À payer</Badge>;
    case "NONE":
      return <Badge tone="brand">Rien dû</Badge>;
    case "PARTIAL":
      return (
        <span className="inline-flex flex-col items-end gap-0.5">
          <Badge tone="amber">Reste à payer</Badge>
          {r.paidAt && (
            <span className="text-xs tabular-nums text-brand-500">
              payé en partie le {fmtDate(r.paidAt)}
            </span>
          )}
        </span>
      );
    case "PAID":
      return <Badge tone="parc">{r.paidAt ? `Payé le ${fmtDate(r.paidAt)}` : "Payé"}</Badge>;
  }
}

// `tabsRow` : rangée d'onglets de la page Dépenses, quand le compte a aussi la
// caisse de la menuiserie.
export default function ExpenseItemsView({ tabsRow }: { tabsRow?: ReactNode } = {}) {
  const [filter, setFilter] = useState<Filter>("due");
  const [contractId, setContractId] = useState("");

  const q = useQuery({ queryKey: ["expenses", "items"], queryFn: expensesApi.items });
  const rows = useMemo(() => q.data ?? [], [q.data]);

  const contracts = useMemo(() => {
    const seen = new Map<string, string>();
    for (const r of rows) seen.set(r.contractId, r.contractCode);
    return [...seen].map(([value, label]) => ({ value, label }));
  }, [rows]);

  const inContract = contractId ? rows.filter((r) => r.contractId === contractId) : rows;
  const visible = inContract.filter((r) =>
    filter === "due" ? isDue(r) : filter === "paid" ? r.paidAt !== null : true
  );

  // Groupes par contrat, dans l'ordre de l'API (contrats récents d'abord).
  const groups = useMemo(() => {
    const m = new Map<string, ExpenseItemDTO[]>();
    for (const r of visible) {
      const g = m.get(r.contractId);
      if (g) g.push(r);
      else m.set(r.contractId, [r]);
    }
    return [...m.values()];
  }, [visible]);

  return (
    <>
      <PageHeader title="Dépenses" subtitle="Dépenses de tous les contrats, réglées ou non." />
      <div className="mx-auto max-w-page-wide px-4 py-6 short:py-3">
        {tabsRow && <div className="mb-4">{tabsRow}</div>}
        {q.isLoading ? (
          <SkeletonList count={3} lines={4} />
        ) : q.isError ? (
          <QueryError error={q.error} onRetry={() => q.refetch()}>
            Impossible de charger les dépenses
          </QueryError>
        ) : (
          <>
            <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
              <div className="flex flex-wrap gap-2" role="group" aria-label="Statut">
                {FILTERS.map((f) => (
                  <Chip key={f.key} selected={filter === f.key} onClick={() => setFilter(f.key)}>
                    {f.label}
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

            {groups.length === 0 ? (
              <div className="mt-4">
                <EmptyState>
                  {filter === "due"
                    ? "Rien à payer : toutes les dépenses sont réglées."
                    : filter === "paid"
                      ? "Aucune dépense payée pour l'instant."
                      : "Aucune dépense pour l'instant."}
                </EmptyState>
              </div>
            ) : (
              groups.map((g) => {
                const c = g[0];
                return (
                  <section key={c.contractId} className="mt-6">
                    <h2 className="mb-2 flex items-center gap-2 text-base font-semibold text-brand-900">
                      <Link
                        to={`/contracts/${c.contractId}`}
                        className="underline-offset-2 hover:underline"
                      >
                        {c.contractCode}
                      </Link>
                      {c.contractStatus === "CLOSED" && <Badge>Clôturé</Badge>}
                    </h2>
                    {/* Téléphone : deux colonnes, la date passe sous le libellé. */}
                    <Card pad="sm">
                      <table className="w-full table-fixed text-base">
                        <thead className="text-left text-sm text-brand-500">
                          <tr>
                            <Th>Dépense</Th>
                            <Th className="hidden w-28 sm:table-cell">Date</Th>
                            <Th className="w-44 pr-0 text-right sm:w-60">Statut</Th>
                          </tr>
                        </thead>
                        <tbody>
                          {g.map((r) => {
                            const qty = quantityText(r);
                            return (
                              <tr
                                key={r.rowId}
                                className="border-t border-brand-100 align-top sm:align-middle"
                              >
                                <Td className="py-2 sm:py-1">
                                  <span className="font-medium text-brand-900">{r.label}</span>
                                  {r.kind === "computed" && (
                                    <span className="ml-2 text-xs text-brand-500">calculée</span>
                                  )}
                                  {qty && (
                                    <div className="text-sm tabular-nums text-brand-500">{qty}</div>
                                  )}
                                  {r.date && (
                                    <div className="text-sm tabular-nums text-brand-500 sm:hidden">
                                      {fmtDate(r.date)}
                                    </div>
                                  )}
                                </Td>
                                <Td className="hidden whitespace-nowrap text-sm tabular-nums text-brand-500 sm:table-cell">
                                  {r.date ? fmtDate(r.date) : "—"}
                                </Td>
                                <Td className="py-2 pr-0 text-right sm:py-1.5">
                                  <Status r={r} />
                                </Td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </Card>
                  </section>
                );
              })
            )}
          </>
        )}
      </div>
    </>
  );
}
