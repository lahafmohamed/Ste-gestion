import { useState } from "react";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  OFFICE_EXPENSE_CATEGORIES,
  PAYMENT_METHOD_LABELS,
  PAYMENT_METHODS,
  type OfficeExpenseCreateInput,
  type OfficeExpenseDTO,
} from "@ste/shared";
import Badge from "./ui/Badge";
import Button from "./ui/Button";
import Card, { Kpi, SectionHeading } from "./ui/Card";
import ConfirmDialog from "./ui/ConfirmDialog";
import DateField from "./ui/DateField";
import { EmptyState, FormError, QueryError } from "./ui/Feedback";
import Input, { Field } from "./ui/Input";
import SelectField from "./ui/SelectField";
import { SkeletonList } from "./ui/Skeleton";
import { Td, Th } from "./ui/Table";
import { IconX } from "./icons";
import { fmtDate, parseAmount } from "./ExpenseAccounts";
import { PeriodSelect, currentMonth, dateAtNoon, monthLabel } from "./ExpensePeriod";
import { officeExpensesApi } from "../lib/api";
import { useCan } from "../lib/auth";
import { fmtFcfa, normalizeDecimal, todayISO } from "../lib/format";

// ── Dépenses du bureau, hors contrat (onglet de la page Dépenses) ───────
// Frais généraux qu'aucun contrat ne porte : carburant, loyer, fournitures…
// Saisies au bureau, réglées à la saisie (pas de bon de paiement). Lecture
// `finances.view`, saisie et suppression `finances.edit`.

type Method = (typeof PAYMENT_METHODS)[number];
const METHOD_OPTIONS = PAYMENT_METHODS.map((m) => ({ value: m, label: PAYMENT_METHOD_LABELS[m] }));
const CATEGORY_OPTIONS = OFFICE_EXPENSE_CATEGORIES.map((c) => ({ value: c, label: c }));

function ExpenseForm({ onSaved }: { onSaved: (date: string) => void }) {
  const qc = useQueryClient();
  const [date, setDate] = useState(todayISO());
  const [category, setCategory] = useState("");
  const [label, setLabel] = useState("");
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState<Method>("CASH");
  const [reference, setReference] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);

  const create = useMutation({
    mutationFn: (data: OfficeExpenseCreateInput) => officeExpensesApi.create(data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["office-expenses"] });
      setLabel("");
      setAmount("");
      setReference("");
      setNote("");
      onSaved(date);
    },
    onError: (e: Error) => setError(e.message),
  });

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!label.trim()) {
      setError("Saisir le libellé de la dépense");
      return;
    }
    const n = parseAmount(amount);
    if (!(n > 0)) {
      setError("Saisir le montant");
      return;
    }
    create.mutate({
      label: label.trim(),
      category: category || undefined,
      amount: String(n),
      note: note.trim() || undefined,
      expenseDate: dateAtNoon(date),
      method,
      reference: reference.trim() || undefined,
    });
  }

  return (
    <form onSubmit={submit} className="rounded-xl bg-white p-4 shadow-card">
      <h2 className="text-base font-semibold tracking-tight text-brand-900">
        Nouvelle dépense du bureau
      </h2>
      <p className="mt-1 text-sm text-brand-600">
        Hors contrat : elle n'entre dans le coût d'aucun contrat.
      </p>
      <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Field label="Date">
          <DateField value={date} onChange={setDate} max={todayISO()} />
        </Field>
        <Field label="Catégorie">
          <SelectField
            value={category}
            onChange={setCategory}
            options={CATEGORY_OPTIONS}
            placeholder="Sans catégorie"
            aria-label="Catégorie"
          />
        </Field>
        <Field label="Libellé" className="col-span-2">
          <Input
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="Gasoil du groupe, loyer de décembre…"
            maxLength={120}
          />
        </Field>
        <Field label="Montant (FCFA)">
          <Input
            inputMode="decimal"
            value={amount}
            onChange={(e) => setAmount(normalizeDecimal(e.target.value))}
            placeholder="0"
            className="text-right tabular-nums"
          />
        </Field>
        <Field label="Mode">
          <SelectField
            value={method}
            onChange={(v) => setMethod(v as Method)}
            options={METHOD_OPTIONS}
            aria-label="Mode de paiement"
          />
        </Field>
        <Field label="Référence" className="col-span-2">
          <Input
            value={reference}
            onChange={(e) => setReference(e.target.value)}
            placeholder="N° de chèque, de reçu… (facultatif)"
            maxLength={60}
          />
        </Field>
        <Field label="Note" className="col-span-2 sm:col-span-4">
          <Input
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Facultatif — à qui, pourquoi"
            maxLength={300}
          />
        </Field>
      </div>
      {error && (
        <div className="mt-3">
          <FormError>{error}</FormError>
        </div>
      )}
      <div className="mt-4 flex justify-end">
        <Button type="submit" variant="primary" disabled={create.isPending}>
          {create.isPending ? "Enregistrement…" : "Enregistrer la dépense"}
        </Button>
      </div>
    </form>
  );
}

export default function OfficeExpensesPanel() {
  const can = useCan();
  const qc = useQueryClient();
  const canEdit = can("finances.edit");

  const [month, setMonth] = useState(currentMonth());
  const [del, setDel] = useState<OfficeExpenseDTO | null>(null);

  const q = useQuery({
    queryKey: ["office-expenses", month],
    queryFn: () => officeExpensesApi.list(month || undefined),
    placeholderData: keepPreviousData,
  });

  const remove = useMutation({
    mutationFn: officeExpensesApi.remove,
    onSuccess: () => qc.invalidateQueries({ queryKey: ["office-expenses"] }),
  });

  if (q.isLoading) return <SkeletonList count={3} lines={3} />;
  if (q.isError || !q.data)
    return (
      <QueryError error={q.error} onRetry={() => q.refetch()}>
        Impossible de charger les dépenses du bureau
      </QueryError>
    );

  const d = q.data;
  const n = d.expenses.length;

  return (
    <>
      <Kpi
        className="tabular-nums sm:max-w-sm"
        label={`Dépenses du bureau · ${month ? monthLabel(month) : "toutes périodes"}`}
        value={fmtFcfa(d.total)}
        hint={`${n} dépense${n > 1 ? "s" : ""} hors contrat`}
      />

      {canEdit && (
        <div className="mt-6">
          <ExpenseForm
            onSaved={(date) => {
              // Une saisie datée hors de la période affichée : on l'y suit.
              if (month && date.slice(0, 7) !== month) setMonth(date.slice(0, 7));
            }}
          />
        </div>
      )}

      <SectionHeading
        className="mt-8"
        right={<PeriodSelect value={month} onChange={setMonth} months={d.months} />}
      >
        Dépenses hors contrat
      </SectionHeading>

      {remove.isError && (
        <div className="mb-3">
          <FormError>Suppression échouée : {(remove.error as Error).message}</FormError>
        </div>
      )}

      {n === 0 ? (
        <EmptyState>
          {month
            ? `Aucune dépense du bureau en ${monthLabel(month)}.`
            : "Aucune dépense du bureau. Carburant, loyer, fournitures : ce qu'aucun contrat ne porte."}
        </EmptyState>
      ) : (
        // Téléphone : la date passe sous le libellé, le tableau ne déborde pas.
        <Card pad="sm">
          <table className="w-full table-fixed text-base">
            <thead className="text-left text-sm text-brand-500">
              <tr>
                <Th className="hidden w-28 sm:table-cell">Date</Th>
                <Th>Dépense</Th>
                <Th right className="w-36 sm:w-40">Montant</Th>
                {canEdit && <Th className="w-11 pr-0" />}
              </tr>
            </thead>
            <tbody>
              {d.expenses.map((e) => (
                <tr key={e.id} className="border-t border-brand-100 align-top">
                  <Td className="hidden whitespace-nowrap py-2.5 text-sm tabular-nums text-brand-500 sm:table-cell">
                    {fmtDate(e.expenseDate)}
                  </Td>
                  <Td className="py-2">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="break-words font-medium text-brand-900">{e.label}</span>
                      {e.category && <Badge>{e.category}</Badge>}
                    </div>
                    {e.note && <div className="break-words text-sm text-brand-600">{e.note}</div>}
                    <div className="text-sm text-brand-500">
                      <span className="tabular-nums sm:hidden">{fmtDate(e.expenseDate)} · </span>
                      {PAYMENT_METHOD_LABELS[e.method]}
                      {e.reference && ` n° ${e.reference}`}
                      {e.createdBy && ` · saisi par ${e.createdBy}`}
                    </div>
                  </Td>
                  <Td num className="whitespace-nowrap py-2 font-medium text-brand-900">
                    {fmtFcfa(e.amount)}
                  </Td>
                  {canEdit && (
                    <Td className="py-0 pr-0 text-right">
                      <Button
                        size="xs"
                        variant="ghost-danger"
                        className="w-11 !px-0"
                        aria-label={`Supprimer « ${e.label} »`}
                        onClick={() => setDel(e)}
                      >
                        <IconX width={18} height={18} />
                      </Button>
                    </Td>
                  )}
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t border-brand-200 font-medium text-brand-900">
                <Td className="hidden sm:table-cell" />
                <Td className="py-2">Total</Td>
                <Td num className="whitespace-nowrap py-2">
                  {fmtFcfa(d.total)}
                </Td>
                {canEdit && <Td />}
              </tr>
            </tfoot>
          </table>
        </Card>
      )}

      <ConfirmDialog
        open={del !== null}
        title="Supprimer cette dépense ?"
        confirmLabel="Supprimer"
        pending={remove.isPending}
        onConfirm={() => {
          if (del) remove.mutate(del.id);
          setDel(null);
        }}
        onCancel={() => setDel(null)}
      >
        {del ? `${del.label} — ${fmtFcfa(del.amount)}, le ${fmtDate(del.expenseDate)}.` : null}
      </ConfirmDialog>
    </>
  );
}
