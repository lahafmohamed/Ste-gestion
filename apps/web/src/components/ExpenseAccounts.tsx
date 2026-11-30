import { useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { EXPENSE_KEYS, type ExpenseRowDTO } from "@ste/shared";
import Badge from "./ui/Badge";
import Button from "./ui/Button";
import Card from "./ui/Card";
import DateField from "./ui/DateField";
import { EmptyState, FormError } from "./ui/Feedback";
import Input, { Field } from "./ui/Input";
import SelectField from "./ui/SelectField";
import { TableWrap, Td, Th } from "./ui/Table";
import { IconChevronDown } from "./icons";
import { expensesApi, vouchersApi } from "../lib/api";
import { fmtFcfa, normalizeDecimal, todayISO } from "../lib/format";

// Comptes des postes calculés (SODEFOR, Ibrahim, Transport…) : sortis de la
// page Dépenses le 2026-11-30 pour la page Comptes, qui les montre aussi en
// tableau contrat × compte, en relevé daté et par avances / bonus.

export function fmtDate(iso: string): string {
  return new Date(iso).toLocaleDateString("fr-FR");
}

/** Montant tapé → nombre (virgule acceptée) ; NaN si vide. */
export function parseAmount(v: string): number {
  return v.trim() === "" ? NaN : Number(v.replace(",", "."));
}

// Un compte par poste fixe (SODEFOR, Ibrahim, Transport…), suivi sur tous les
// contrats : dû cumulé, payé cumulé, solde. Solde positif = on lui doit ;
// négatif = avance versée (payé au-delà du dû). Une avance se résorbe quand le
// dû monte, se reporte sur un autre contrat, ou se solde par un bonus — somme
// que le patron accorde en plus du prix, ajoutée au dû du poste.

export type Account = {
  key: string;
  label: string;
  rows: ExpenseRowDTO[];
  amount: number;
  paid: number;
  balance: number;
};

export function buildAccounts(rows: ExpenseRowDTO[]): Account[] {
  const byKey = new Map<string, ExpenseRowDTO[]>();
  for (const r of rows) {
    if (r.kind !== "computed" || !r.key) continue;
    const g = byKey.get(r.key);
    if (g) g.push(r);
    else byKey.set(r.key, [r]);
  }
  return EXPENSE_KEYS.flatMap((key) => {
    const g = byKey.get(key);
    if (!g) return [];
    const amount = g.reduce((s, r) => s + Number(r.amount), 0);
    const paid = g.reduce((s, r) => s + Number(r.paidAmount ?? 0), 0);
    const balance = Math.abs(amount - paid) < 1 ? 0 : amount - paid;
    return [{ key, label: g[0].label, rows: g, amount, paid, balance }];
  });
}

export function BalanceBadge({ balance, size }: { balance: number; size?: "sm" | "md" }) {
  if (balance > 0)
    return (
      <Badge tone="amber" size={size}>
        On lui doit {fmtFcfa(balance)}
      </Badge>
    );
  if (balance < 0)
    return (
      <Badge tone="parc" size={size}>
        Avance {fmtFcfa(-balance)}
      </Badge>
    );
  return (
    <Badge tone="brand" size={size}>
      À jour
    </Badge>
  );
}

// ── Report d'une avance ─────────────────────────────────────────────────
// Le compte a une avance sur un contrat (payé au-delà) et « on lui doit » sur
// un autre : on reporte l'avance plutôt que de se faire rembourser. Même
// poste des deux côtés ; le bon créé (mode Report) trace l'opération.

export function TransferForm({
  label,
  from,
  targets,
  onDone,
  onCancel,
}: {
  label: string;
  /** Ligne source : son `due` est négatif (crédit). */
  from: ExpenseRowDTO;
  /** Lignes du même compte où il reste à payer. */
  targets: ExpenseRowDTO[];
  onDone: (number: string) => void;
  onCancel: () => void;
}) {
  const qc = useQueryClient();
  const credit = -Number(from.due);
  const [toContractId, setToContractId] = useState(targets[0]?.contractId ?? "");
  const target = targets.find((t) => t.contractId === toContractId);
  const [amount, setAmount] = useState(() =>
    String(Math.min(credit, Number(targets[0]?.due ?? credit)))
  );
  const [date, setDate] = useState(todayISO());
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);

  const transfer = useMutation({
    mutationFn: vouchersApi.transfer,
    onSuccess: (v) => {
      qc.invalidateQueries({ queryKey: ["expenses"] });
      qc.invalidateQueries({ queryKey: ["vouchers"] });
      onDone(v.number);
    },
    onError: (e: Error) => setError(e.message),
  });

  function pickTarget(id: string) {
    setToContractId(id);
    const t = targets.find((x) => x.contractId === id);
    if (t) setAmount(String(Math.min(credit, Number(t.due))));
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const n = parseAmount(amount);
    if (!(n > 0)) return setError("Montant requis");
    if (n > credit + 0.5)
      return setError(`${from.contractCode} n'a que ${fmtFcfa(credit)} d'avance`);
    if (!toContractId) return setError("Choisir le contrat cible");
    transfer.mutate({
      key: from.key!,
      fromContractId: from.contractId,
      toContractId,
      amount: String(n),
      transferredAt: new Date(`${date}T12:00:00`),
      note: note.trim() || undefined,
    });
  }

  return (
    <form
      onSubmit={submit}
      className="mt-3 rounded-lg bg-brand-50 p-3 ring-1 ring-inset ring-brand-100"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="text-sm font-medium text-brand-900">
          Reporter l'avance de {from.contractCode} — {label}
        </span>
        <span className="text-sm tabular-nums text-brand-600">
          avance {fmtFcfa(credit)}
        </span>
      </div>
      {targets.length === 0 ? (
        <p className="mt-2 text-sm text-brand-600">
          Aucun autre contrat où ce compte reste à payer.
        </p>
      ) : (
        <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Field label="Vers le contrat" className="col-span-2">
            <SelectField
              value={toContractId}
              onChange={pickTarget}
              options={targets.map((t) => ({
                value: t.contractId,
                label: t.contractCode,
                hint: `on lui doit ${fmtFcfa(t.due)}`,
              }))}
              aria-label="Contrat cible"
            />
          </Field>
          <Field label="Montant reporté">
            <Input
              inputMode="decimal"
              value={amount}
              onChange={(e) => setAmount(normalizeDecimal(e.target.value))}
              className="text-right tabular-nums"
            />
          </Field>
          <Field label="Date">
            <DateField value={date} onChange={setDate} max={todayISO()} />
          </Field>
          <Field label="Note" className="col-span-2 sm:col-span-3">
            <Input
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Facultatif"
              maxLength={300}
            />
          </Field>
          <div className="col-span-2 flex items-end justify-end gap-2 sm:col-span-1">
            <Button onClick={onCancel}>Annuler</Button>
            <Button type="submit" variant="primary" disabled={transfer.isPending}>
              {transfer.isPending ? "Report…" : "Reporter"}
            </Button>
          </div>
          {target && parseAmount(amount) > 0 && (
            <p className="col-span-2 text-xs tabular-nums text-brand-600 sm:col-span-4">
              Après report : {from.contractCode} gardera{" "}
              {fmtFcfa(Math.max(0, credit - parseAmount(amount)))} d'avance, on devra{" "}
              {fmtFcfa(Math.max(0, Number(target.due) - parseAmount(amount)))} sur{" "}
              {target.contractCode}.
            </p>
          )}
        </div>
      )}
      {error && (
        <div className="mt-2">
          <FormError>{error}</FormError>
        </div>
      )}
    </form>
  );
}

// ── Bonus sur un compte ─────────────────────────────────────────────────
// Le prix au m³ ne change pas : le patron accorde une somme en plus, sur un
// contrat. Elle s'ajoute au dû du poste. Ouvert sur une ligne en avance, le
// formulaire propose l'avance comme montant : « ce qu'on a payé en plus était
// un bonus ».

export function BonusForm({
  label,
  row,
  onCancel,
}: {
  label: string;
  row: ExpenseRowDTO;
  onCancel: () => void;
}) {
  const qc = useQueryClient();
  const advance = Math.max(0, -Number(row.due));
  // Un bonus se donne en francs entiers ; le dû calculé (m³ × prix) a des centimes.
  const [amount, setAmount] = useState(advance > 0 ? String(Math.round(advance)) : "");
  const [date, setDate] = useState(todayISO());
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);

  const refresh = () => qc.invalidateQueries({ queryKey: ["expenses"] });
  const add = useMutation({
    mutationFn: expensesApi.addBonus,
    onSuccess: () => {
      refresh();
      setAmount("");
      setNote("");
    },
    onError: (e: Error) => setError(e.message),
  });
  const remove = useMutation({
    mutationFn: expensesApi.removeBonus,
    onSuccess: refresh,
    onError: (e: Error) => setError(e.message),
  });

  const typed = parseAmount(amount);
  // Solde après ce bonus : positif = reste à payer, négatif = avance restante.
  const after = Number.isNaN(typed) ? null : Number(row.due) + typed;

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!(typed > 0)) return setError("Montant du bonus requis");
    add.mutate({
      contractId: row.contractId,
      key: row.key!,
      amount: String(typed),
      grantedAt: new Date(`${date}T12:00:00`),
      note: note.trim() || undefined,
    });
  }

  return (
    <form
      onSubmit={submit}
      className="mt-3 rounded-lg bg-brand-50 p-3 ring-1 ring-inset ring-brand-100"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="text-sm font-medium text-brand-900">
          Bonus — {label} · {row.contractCode}
        </span>
        <span className="text-sm tabular-nums text-brand-600">
          {advance > 0
            ? `avance en cours ${fmtFcfa(advance)}`
            : `dû ${fmtFcfa(row.amount)} · payé ${fmtFcfa(row.paidAmount ?? 0)}`}
        </span>
      </div>

      {row.bonuses.length > 0 && (
        <ul className="mt-2 divide-y divide-brand-100 rounded-lg bg-white ring-1 ring-brand-100">
          {row.bonuses.map((b) => (
            <li key={b.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-1.5">
              <span className="min-w-0 flex-1 text-sm text-brand-700">
                <span className="tabular-nums">{fmtDate(b.grantedAt)}</span>
                {b.note && <span className="text-brand-500"> · {b.note}</span>}
              </span>
              <span className="font-medium tabular-nums text-brand-900">{fmtFcfa(b.amount)}</span>
              <Button
                size="xs"
                variant="ghost-danger"
                disabled={remove.isPending}
                onClick={() => remove.mutate(b.id)}
              >
                Retirer
              </Button>
            </li>
          ))}
        </ul>
      )}

      <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Field label="Montant du bonus">
          <Input
            inputMode="decimal"
            value={amount}
            onChange={(e) => setAmount(normalizeDecimal(e.target.value))}
            placeholder="FCFA"
            className="text-right tabular-nums"
          />
        </Field>
        <Field label="Accordé le">
          <DateField value={date} onChange={setDate} max={todayISO()} />
        </Field>
        <Field label="Note" className="col-span-2">
          <Input
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Facultatif — pourquoi ce bonus"
            maxLength={300}
          />
        </Field>
        <p className="col-span-2 self-center text-xs tabular-nums text-brand-600 sm:col-span-2">
          {after === null
            ? "Le bonus s'ajoute au dû de ce compte sur ce contrat ; le prix ne change pas."
            : after > 0.5
              ? `Après ce bonus : reste ${fmtFcfa(after)} à payer.`
              : after < -0.5
                ? `Après ce bonus : avance restante ${fmtFcfa(-after)}.`
                : "Après ce bonus : compte à jour sur ce contrat."}
        </p>
        <div className="col-span-2 flex items-end justify-end gap-2">
          <Button onClick={onCancel}>Fermer</Button>
          <Button type="submit" variant="primary" disabled={add.isPending}>
            {add.isPending ? "Enregistrement…" : "Ajouter le bonus"}
          </Button>
        </div>
      </div>
      {error && (
        <div className="mt-2">
          <FormError>{error}</FormError>
        </div>
      )}
    </form>
  );
}

export function AccountList({
  accounts,
  canEdit,
  onTransferred,
}: {
  /** `buildAccounts` sur toutes les lignes : un compte se lit sur tous les contrats. */
  accounts: Account[];
  canEdit: boolean;
  onTransferred: (number: string) => void;
}) {
  const [open, setOpen] = useState<string | null>(null);
  // Ligne source du report en cours (rowId), une à la fois.
  const [transferFrom, setTransferFrom] = useState<string | null>(null);
  // Ligne dont on saisit un bonus (rowId) ; exclusif avec le report.
  const [bonusFor, setBonusFor] = useState<string | null>(null);

  if (accounts.length === 0)
    return (
      <EmptyState>
        Aucun compte : les postes de prix des contrats (SODEFOR, Ibrahim, transport…)
        apparaissent ici dès qu'un prix est renseigné.
      </EmptyState>
    );

  return (
    <>
      <ul className="flex flex-col gap-3">
        {accounts.map((a) => {
          const shown = open === a.key;
          return (
            <li key={a.key}>
              <Card pad="sm">
                <button
                  type="button"
                  onClick={() => setOpen(shown ? null : a.key)}
                  aria-expanded={shown}
                  className="flex min-h-touch w-full flex-wrap items-center gap-x-4 gap-y-2 text-left"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block text-base font-semibold text-brand-900">{a.label}</span>
                    <span className="block text-sm tabular-nums text-brand-600">
                      Dû {fmtFcfa(a.amount)} · payé {fmtFcfa(a.paid)} · {a.rows.length} contrat
                      {a.rows.length > 1 ? "s" : ""}
                    </span>
                  </span>
                  <BalanceBadge balance={a.balance} size="md" />
                  <IconChevronDown
                    width={18}
                    height={18}
                    className={`shrink-0 text-brand-500 transition-transform duration-150${
                      shown ? " rotate-180" : ""
                    }`}
                  />
                </button>
                {shown && (
                  <TableWrap className="mt-2 border-t border-brand-100 pt-2">
                    <table className="w-full min-w-[520px] text-base">
                      <thead className="text-left text-sm text-brand-500">
                        <tr>
                          <Th>Contrat</Th>
                          <Th>Quantité</Th>
                          <Th right>Dû</Th>
                          <Th right>Payé</Th>
                          <Th className="pr-0 text-right">Solde</Th>
                        </tr>
                      </thead>
                      <tbody>
                        {a.rows.map((r) => (
                          <tr key={r.rowId} className="border-t border-brand-100">
                            <Td>
                              <Link
                                to={`/contracts/${r.contractId}`}
                                className="font-medium text-brand-900 underline-offset-2 hover:underline"
                              >
                                {r.contractCode}
                              </Link>
                              {r.contractStatus === "CLOSED" && <Badge className="ml-2">Clôturé</Badge>}
                            </Td>
                            <Td className="text-sm text-brand-500">{r.detail}</Td>
                            <Td num>{fmtFcfa(r.amount)}</Td>
                            <Td num>{r.paidAmount ? fmtFcfa(r.paidAmount) : "—"}</Td>
                            <Td className="py-1.5 pr-0 text-right">
                              <span className="inline-flex flex-wrap items-center justify-end gap-2">
                                <BalanceBadge balance={Number(r.due)} />
                                {canEdit && Number(r.due) < 0 && a.rows.some((t) => Number(t.due) > 0) && (
                                  <Button
                                    size="xs"
                                    onClick={() => {
                                      setBonusFor(null);
                                      setTransferFrom(transferFrom === r.rowId ? null : r.rowId);
                                    }}
                                    aria-expanded={transferFrom === r.rowId}
                                  >
                                    Transférer
                                  </Button>
                                )}
                                {canEdit && (
                                  <Button
                                    size="xs"
                                    onClick={() => {
                                      setTransferFrom(null);
                                      setBonusFor(bonusFor === r.rowId ? null : r.rowId);
                                    }}
                                    aria-expanded={bonusFor === r.rowId}
                                  >
                                    {Number(r.due) < 0 ? "Passer en bonus" : "Bonus"}
                                  </Button>
                                )}
                              </span>
                            </Td>
                          </tr>
                        ))}
                      </tbody>
                      <tfoot>
                        <tr className="border-t border-brand-200 font-semibold text-brand-900">
                          <Td colSpan={2}>Total</Td>
                          <Td num>{fmtFcfa(a.amount)}</Td>
                          <Td num>{fmtFcfa(a.paid)}</Td>
                          <Td className="py-1.5 pr-0 text-right">
                            <BalanceBadge balance={a.balance} />
                          </Td>
                        </tr>
                      </tfoot>
                    </table>
                  </TableWrap>
                )}
                {shown &&
                  transferFrom &&
                  (() => {
                    const from = a.rows.find((r) => r.rowId === transferFrom);
                    if (!from) return null;
                    return (
                      <TransferForm
                        key={from.rowId}
                        label={a.label}
                        from={from}
                        targets={a.rows.filter((t) => Number(t.due) > 0)}
                        onCancel={() => setTransferFrom(null)}
                        onDone={(n) => {
                          setTransferFrom(null);
                          onTransferred(n);
                        }}
                      />
                    );
                  })()}
                {shown &&
                  bonusFor &&
                  (() => {
                    const row = a.rows.find((r) => r.rowId === bonusFor);
                    if (!row) return null;
                    return (
                      <BonusForm
                        key={row.rowId}
                        label={a.label}
                        row={row}
                        onCancel={() => setBonusFor(null)}
                      />
                    );
                  })()}
              </Card>
            </li>
          );
        })}
      </ul>
    </>
  );
}
