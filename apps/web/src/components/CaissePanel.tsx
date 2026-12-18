import { useState } from "react";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  PAYMENT_METHOD_LABELS,
  PAYMENT_METHODS,
  type CashMovementCreateInput,
  type CashMovementDTO,
} from "@ste/shared";
import Button from "./ui/Button";
import Card, { Kpi, KpiStrip, SectionHeading } from "./ui/Card";
import ConfirmDialog from "./ui/ConfirmDialog";
import DateField from "./ui/DateField";
import { EmptyState, FormError, Notice, QueryError } from "./ui/Feedback";
import Input, { Field } from "./ui/Input";
import SelectField from "./ui/SelectField";
import { SkeletonList } from "./ui/Skeleton";
import { Td, Th } from "./ui/Table";
import { IconPlus, IconX } from "./icons";
import { fmtDate, parseAmount } from "./ExpenseAccounts";
import { PeriodSelect, currentMonth, dateAtNoon, monthLabel } from "./ExpensePeriod";
import { caisseApi } from "../lib/api";
import { useCan } from "../lib/auth";
import { fmtFcfa, normalizeDecimal, todayISO } from "../lib/format";

// ── Caisse de la menuiserie (onglet de la page Dépenses) ────────────────
// L'atelier tient une caisse : le bureau l'approvisionne, chaque dépense de
// l'atelier en sort. Le solde vient de l'API (Σ approvisionnements − Σ
// dépenses, jamais stocké) : supprimer une ligne le rétablit. Une dépense
// au-delà du solde est acceptée — elle a eu lieu —, le solde passe en négatif
// et s'affiche en ambre.
//
// Droits : `caisse.edit` saisit et supprime les dépenses de l'atelier (compte
// du menuisier) ; approvisionner, ou supprimer un approvisionnement, demande
// en plus `finances.edit` (bureau). L'API vérifie les deux.

type Method = (typeof PAYMENT_METHODS)[number];
const METHOD_OPTIONS = PAYMENT_METHODS.map((m) => ({ value: m, label: PAYMENT_METHOD_LABELS[m] }));

/** Formulaire d'un mouvement : dépense de l'atelier ou approvisionnement du bureau. */
function MovementForm({
  kind,
  onSaved,
  onCancel,
}: {
  kind: CashMovementDTO["kind"];
  onSaved: (movedAt: string) => void;
  onCancel?: () => void;
}) {
  const qc = useQueryClient();
  const out = kind === "OUT";
  const [date, setDate] = useState(todayISO());
  const [label, setLabel] = useState("");
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState<Method>("CASH");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);

  const create = useMutation({
    mutationFn: (data: CashMovementCreateInput) => caisseApi.createMovement(data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["caisse"] });
      setLabel("");
      setAmount("");
      setNote("");
      onSaved(date);
    },
    onError: (e: Error) => setError(e.message),
  });

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (out && !label.trim()) {
      setError("Saisir le libellé de la dépense");
      return;
    }
    const n = parseAmount(amount);
    if (!(n > 0)) {
      setError("Saisir le montant");
      return;
    }
    create.mutate({
      kind,
      label: label.trim() || undefined,
      amount: String(n),
      note: note.trim() || undefined,
      movedAt: dateAtNoon(date),
      method: out ? undefined : method,
    });
  }

  return (
    <form onSubmit={submit} className="rounded-xl bg-white p-4 shadow-card">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-base font-semibold tracking-tight text-brand-900">
          {out ? "Nouvelle dépense de l'atelier" : "Approvisionner la caisse"}
        </h2>
        {onCancel && (
          <Button size="xs" onClick={onCancel}>
            Fermer
          </Button>
        )}
      </div>
      <p className="mt-1 text-sm text-brand-600">
        {out
          ? "Le montant sort de la caisse."
          : "Argent remis par le bureau à l'atelier : il s'ajoute au solde."}
      </p>
      <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Field label="Date">
          <DateField value={date} onChange={setDate} max={todayISO()} />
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
        {out ? (
          <Field label="Libellé" className="col-span-2">
            <Input
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="Colle, lames, papier abrasif…"
              maxLength={120}
            />
          </Field>
        ) : (
          <Field label="Mode" className="col-span-2">
            <SelectField
              value={method}
              onChange={(v) => setMethod(v as Method)}
              options={METHOD_OPTIONS}
              aria-label="Mode de remise"
            />
          </Field>
        )}
        <Field label="Note" className="col-span-2 sm:col-span-4">
          <Input
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder={out ? "Facultatif — fournisseur, détail" : "Facultatif — remis à qui"}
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
          {create.isPending
            ? "Enregistrement…"
            : out
              ? "Enregistrer la dépense"
              : "Enregistrer l'approvisionnement"}
        </Button>
      </div>
    </form>
  );
}

/** Solde : ambre seulement à découvert, sinon la teinte passée (une seule classe de couleur). */
function Balance({ v, tone = "" }: { v: string | number; tone?: string }) {
  return <span className={Number(v) < 0 ? "text-amber-700" : tone}>{fmtFcfa(v)}</span>;
}

/** Montant signé d'un mouvement : + approvisionnement (vert sève), − dépense. */
function Signed({ m }: { m: CashMovementDTO }) {
  return m.kind === "IN" ? (
    <span className="text-parc-800">+{fmtFcfa(m.amount)}</span>
  ) : (
    <span className="text-brand-900">{fmtFcfa(-Number(m.amount))}</span>
  );
}

export default function CaissePanel() {
  const can = useCan();
  const qc = useQueryClient();
  const canSpend = can("caisse.edit");
  // Approvisionner = argent du bureau : les deux permissions.
  const canFund = canSpend && can("finances.edit");

  const [month, setMonth] = useState(currentMonth());
  const [funding, setFunding] = useState(false);
  const [del, setDel] = useState<CashMovementDTO | null>(null);

  const q = useQuery({
    queryKey: ["caisse", month],
    queryFn: () => caisseApi.get(month || undefined),
    placeholderData: keepPreviousData,
  });

  const remove = useMutation({
    mutationFn: caisseApi.deleteMovement,
    onSuccess: () => qc.invalidateQueries({ queryKey: ["caisse"] }),
  });

  /** Une saisie datée hors de la période affichée : on l'y suit. */
  function follow(date: string) {
    if (month && date.slice(0, 7) !== month) setMonth(date.slice(0, 7));
  }

  if (q.isLoading) return <SkeletonList count={3} lines={3} />;
  if (q.isError || !q.data)
    return (
      <QueryError error={q.error} onRetry={() => q.refetch()}>
        Impossible de charger la caisse de la menuiserie
      </QueryError>
    );

  const d = q.data;
  const period = month ? monthLabel(month) : "toutes périodes";
  const overdrawn = Number(d.balance) < 0;
  const canDelete = (m: CashMovementDTO) => (m.kind === "IN" ? canFund : canSpend);

  return (
    <>
      <KpiStrip cols={3} stack className="tabular-nums">
        <Kpi
          bare
          label="Solde de la caisse"
          value={<Balance v={d.balance} />}
          hint={overdrawn ? "À découvert" : "Disponible à l'atelier"}
        />
        <Kpi bare label={`Approvisionnements · ${period}`} value={fmtFcfa(d.totalIn)} />
        <Kpi bare label={`Dépenses de l'atelier · ${period}`} value={fmtFcfa(d.totalOut)} />
      </KpiStrip>

      {overdrawn && (
        <Notice tone="warn" className="mt-4">
          La caisse est à découvert de {fmtFcfa(-Number(d.balance))} : les dépenses saisies
          dépassent ce que le bureau a remis. Un approvisionnement du bureau la remet à flot.
        </Notice>
      )}

      {canSpend && (
        <div className="mt-6 flex flex-col gap-4">
          <MovementForm kind="OUT" onSaved={follow} />
          {canFund &&
            (funding ? (
              <MovementForm
                kind="IN"
                onSaved={(date) => {
                  follow(date);
                  setFunding(false);
                }}
                onCancel={() => setFunding(false)}
              />
            ) : (
              <div>
                <Button onClick={() => setFunding(true)}>
                  <IconPlus width={16} height={16} className="-ml-0.5" />
                  Approvisionner la caisse
                </Button>
              </div>
            ))}
        </div>
      )}

      <SectionHeading
        className="mt-8"
        right={<PeriodSelect value={month} onChange={setMonth} months={d.months} />}
      >
        Mouvements de la caisse
      </SectionHeading>

      {remove.isError && (
        <div className="mb-3">
          <FormError>Suppression échouée : {(remove.error as Error).message}</FormError>
        </div>
      )}

      {d.movements.length === 0 ? (
        <EmptyState>
          {month
            ? `Aucun mouvement en ${monthLabel(month)}.`
            : "Aucun mouvement. Le bureau approvisionne la caisse, l'atelier y saisit ses dépenses."}
          {month && Number(d.opening) !== 0 && ` Solde reporté : ${fmtFcfa(d.opening)}.`}
        </EmptyState>
      ) : (
        // Téléphone : deux colonnes — la date passe sous le libellé, le solde
        // sous le montant ; le tableau ne déborde pas.
        <Card pad="sm">
          <table className="w-full table-fixed text-base">
            <thead className="text-left text-sm text-brand-500">
              <tr>
                <Th className="hidden w-28 sm:table-cell">Date</Th>
                <Th>Mouvement</Th>
                <Th right className="w-36 sm:w-40">Montant</Th>
                <Th right className="hidden w-40 sm:table-cell">Solde</Th>
                <Th className="w-11 pr-0" />
              </tr>
            </thead>
            <tbody>
              {d.movements.map((m) => (
                <tr key={m.id} className="border-t border-brand-100 align-top">
                  <Td className="hidden whitespace-nowrap py-2.5 text-sm tabular-nums text-brand-500 sm:table-cell">
                    {fmtDate(m.movedAt)}
                  </Td>
                  <Td className="py-2">
                    <div className="break-words font-medium text-brand-900">{m.label}</div>
                    {m.note && <div className="break-words text-sm text-brand-600">{m.note}</div>}
                    <div className="text-sm text-brand-500">
                      <span className="tabular-nums sm:hidden">{fmtDate(m.movedAt)} · </span>
                      {m.kind === "IN" && m.method && `${PAYMENT_METHOD_LABELS[m.method]} · `}
                      {m.createdBy ? `saisi par ${m.createdBy}` : "saisi"}
                    </div>
                  </Td>
                  <Td num className="py-2 font-medium">
                    <div className="whitespace-nowrap">
                      <Signed m={m} />
                    </div>
                    <div className="whitespace-nowrap text-sm font-normal text-brand-500 sm:hidden">
                      solde <Balance v={m.balanceAfter} />
                    </div>
                  </Td>
                  <Td num className="hidden whitespace-nowrap py-2 sm:table-cell">
                    <Balance v={m.balanceAfter} tone="text-brand-700" />
                  </Td>
                  <Td className="py-0 pr-0 text-right">
                    {canDelete(m) && (
                      <Button
                        size="xs"
                        variant="ghost-danger"
                        className="w-11 !px-0"
                        aria-label={`Supprimer « ${m.label} »`}
                        onClick={() => setDel(m)}
                      >
                        <IconX width={18} height={18} />
                      </Button>
                    )}
                  </Td>
                </tr>
              ))}
            </tbody>
            {month && (
              <tfoot>
                <tr className="border-t border-brand-200 text-sm text-brand-600">
                  <Td className="hidden sm:table-cell" />
                  <Td className="py-2">Solde au début de {monthLabel(month)}</Td>
                  <Td num className="py-2 sm:hidden">
                    <Balance v={d.opening} />
                  </Td>
                  <Td className="hidden sm:table-cell" />
                  <Td num className="hidden py-2 sm:table-cell">
                    <Balance v={d.opening} />
                  </Td>
                  <Td />
                </tr>
              </tfoot>
            )}
          </table>
        </Card>
      )}

      <ConfirmDialog
        open={del !== null}
        title={
          del?.kind === "IN" ? "Supprimer cet approvisionnement ?" : "Supprimer cette dépense ?"
        }
        confirmLabel="Supprimer"
        pending={remove.isPending}
        onConfirm={() => {
          if (del) remove.mutate(del.id);
          setDel(null);
        }}
        onCancel={() => setDel(null)}
      >
        {del
          ? `${del.label} — ${fmtFcfa(del.amount)}, le ${fmtDate(del.movedAt)}. Le solde de la caisse ${
              del.kind === "IN" ? "baisse" : "remonte"
            } d'autant.`
          : null}
      </ConfirmDialog>
    </>
  );
}
