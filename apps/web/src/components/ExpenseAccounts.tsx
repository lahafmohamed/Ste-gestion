import { useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  EXPENSE_KEYS,
  PAYMENT_METHOD_LABELS,
  type AccountEventDTO,
  type ExpenseRowDTO,
} from "@ste/shared";
import Button, { buttonCls } from "./ui/Button";
import Card from "./ui/Card";
import DateField from "./ui/DateField";
import { EmptyState, FormError, QueryError } from "./ui/Feedback";
import Input, { Field } from "./ui/Input";
import SelectField from "./ui/SelectField";
import { SkeletonLine } from "./ui/Skeleton";
import { IconArrowRight, IconChevronDown } from "./icons";
import { expensesApi, vouchersApi } from "../lib/api";
import { fmtDec3, fmtFcfa, fmtInt, normalizeDecimal, todayISO } from "../lib/format";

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

// Un compte par tiers (SODEFOR, Ibrahim, Transport…), suivi sur tous les
// contrats : dû cumulé, payé cumulé, solde. Solde positif = on lui doit ;
// négatif = avance versée (payé au-delà du dû). Une avance se résorbe quand le
// dû monte, se reporte sur un autre contrat, ou se solde par un bonus — somme
// que le patron accorde en plus du prix, ajoutée au dû du poste.
//
// Un compte peut porter plusieurs postes : Ibrahim fait le cubage ET le
// sous-cubage (dit le 2026-12-03) — un seul compte, solde net, mais chaque
// poste garde ses lignes, ses paiements et son total. Le poste IBRAHIM est le
// cubage (m³ Ø × prix), le poste CUBAGE le sous-cubage (camions × prix).

export type ExpenseKey = NonNullable<ExpenseRowDTO["key"]>;

/** Compte d'un poste, quand il n'est pas le sien propre. */
const ACCOUNT_OF: Partial<Record<ExpenseKey, ExpenseKey>> = { CUBAGE: "IBRAHIM" };
const ACCOUNT_LABELS: Partial<Record<ExpenseKey, string>> = { IBRAHIM: "Ibrahim" };
/** Nom du poste à l'intérieur d'un compte à plusieurs postes. */
const PART_LABELS: Partial<Record<ExpenseKey, string>> = {
  IBRAHIM: "Cubage",
  CUBAGE: "Sous-cubage",
};

export function accountOf(key: ExpenseKey): ExpenseKey {
  return ACCOUNT_OF[key] ?? key;
}

/** Libellé du poste dans son compte (« Cubage », « Sous-cubage ») ; null si poste unique. */
export function partOf(key: ExpenseKey | null): string | null {
  return key ? (PART_LABELS[key] ?? null) : null;
}

/** Compte et poste en clair : « Ibrahim · Sous-cubage », sinon le libellé de la ligne. */
export function postLabel(key: ExpenseKey | null, fallback: string): string {
  const part = partOf(key);
  return key && part ? `${ACCOUNT_LABELS[accountOf(key)] ?? fallback} · ${part}` : fallback;
}

export type AccountPart = {
  key: ExpenseKey;
  label: string;
  amount: number;
  paid: number;
  balance: number;
};

export type Account = {
  /** Poste principal du compte (IBRAHIM pour cubage + sous-cubage). */
  key: ExpenseKey;
  label: string;
  /** Lignes contrat × poste, dans l'ordre de l'API : les postes d'un contrat se suivent. */
  rows: ExpenseRowDTO[];
  /** Un par poste ; plus d'un = colonne Poste et sous-totaux. */
  parts: AccountPart[];
  /** Contrats distincts (une ligne par poste). */
  contracts: number;
  amount: number;
  paid: number;
  balance: number;
};

function sums(rows: ExpenseRowDTO[]) {
  const amount = rows.reduce((s, r) => s + Number(r.amount), 0);
  const paid = rows.reduce((s, r) => s + Number(r.paidAmount ?? 0), 0);
  return { amount, paid, balance: Math.abs(amount - paid) < 1 ? 0 : amount - paid };
}

export function buildAccounts(rows: ExpenseRowDTO[]): Account[] {
  const byAccount = new Map<ExpenseKey, ExpenseRowDTO[]>();
  for (const r of rows) {
    if (r.kind !== "computed" || !r.key) continue;
    const id = accountOf(r.key);
    const g = byAccount.get(id);
    if (g) g.push(r);
    else byAccount.set(id, [r]);
  }
  return EXPENSE_KEYS.flatMap((key) => {
    const g = byAccount.get(key);
    if (!g) return [];
    const parts = EXPENSE_KEYS.flatMap((k) => {
      const pr = g.filter((r) => r.key === k);
      if (pr.length === 0) return [];
      return [{ key: k, label: PART_LABELS[k] ?? pr[0].label, ...sums(pr) }];
    });
    return [
      {
        key,
        label: ACCOUNT_LABELS[key] ?? g[0].label,
        rows: g,
        parts,
        contracts: new Set(g.map((r) => r.contractId)).size,
        ...sums(g),
      },
    ];
  });
}

/** Écart d'arrondi (centimes du m³ × prix) : ne fait pas un solde. */
export function clean(n: number): number {
  return Math.abs(n) < 1 ? 0 : n;
}

// ── Solde : une seule lecture sur toute la page Comptes ─────────────────
// Ambre = on lui doit ; vert + le mot « avance » = payé au-delà du dû ; gris
// = à jour. Plus de pastilles (2026-12-03) : dans une colonne de chiffres, un
// chiffre coloré se lit mieux qu'une étiquette, et le mot accompagne la
// couleur dès qu'elle ne suffit pas (l'avance, le « à jour »).

/** Cellule de colonne en FCFA (sans unité). `stack` : « avance » sous le chiffre. */
export function SoldeCell({ v, stack = false }: { v: number | null; stack?: boolean }) {
  if (v === null) return <span className="text-brand-500">—</span>;
  const n = clean(v);
  if (n > 0) return <span className="font-medium text-amber-700">{fmtInt(n)}</span>;
  if (n < 0)
    return (
      <span className="font-medium text-parc-800">
        {fmtInt(-n)}
        <span className={`font-normal ${stack ? "block text-xs" : "ml-1 text-sm"}`}>avance</span>
      </span>
    );
  return <span className="text-brand-500">à jour</span>;
}

/** Solde d'un compte ou d'un relevé : libellé au-dessus, montant en FCFA. */
export function SoldeFigure({
  v,
  extra = false,
  align = "right",
}: {
  v: number;
  /** Dépenses ajoutées : « Reste à payer » plutôt que « On lui doit ». */
  extra?: boolean;
  /** wrap : à gauche au téléphone (passé sous le titre), à droite dès sm. */
  align?: "left" | "right" | "wrap";
}) {
  const n = clean(v);
  const [label, tone] =
    n > 0
      ? [extra ? "Reste à payer" : "On lui doit", "text-amber-700"]
      : n < 0
        ? ["Avance versée", "text-parc-800"]
        : ["Solde", "text-brand-700"];
  return (
    <span
      className={`block ${
        align === "right" ? "text-right" : align === "wrap" ? "text-left sm:text-right" : "text-left"
      }`}
    >
      <span className="block text-sm text-brand-600">{label}</span>
      <span className={`block whitespace-nowrap text-lg font-semibold tabular-nums ${tone}`}>
        {n === 0 ? "À jour" : fmtFcfa(Math.abs(n))}
      </span>
    </span>
  );
}

// ── Relevé ──────────────────────────────────────────────────────────────
// Le dû d'un poste n'a pas de date (m³ × prix recalculé à la volée) : un
// relevé part du dû calculé à ce jour hors bonus, ajoute les bonus (datés),
// retire les règlements, et finit exactement sur le solde. Un seul calcul pour
// l'onglet Historique (un compte) et le détail d'un contrat (Par compte).

/** Bons et bonus repris du classeur Numbers : la note porte cette marque. */
export const HISTO_MARK = /^\[Historique Numbers[^\]]*\]\s*/;

/** Effet sur le solde : un bonus l'augmente, un règlement le baisse. */
export function effect(e: AccountEventDTO): number {
  return e.kind === "bonus" ? Number(e.amount) : -Number(e.amount);
}

/**
 * Relevé de lignes d'un même compte : `opening` = dû calculé hors bonus,
 * `after` = solde après chaque mouvement (événements du plus ancien au plus
 * récent), `closing` = solde final, égal à montant − payé.
 */
export function statement(rows: ExpenseRowDTO[], events: AccountEventDTO[]) {
  const amount = rows.reduce((s, r) => s + Number(r.amount), 0);
  const paid = rows.reduce((s, r) => s + Number(r.paidAmount ?? 0), 0);
  const bonus = rows.reduce(
    (s, r) => s + r.bonuses.reduce((t, b) => t + Number(b.amount), 0),
    0
  );
  const opening = amount - bonus;
  const after = new Map<string, number>();
  let run = opening;
  for (const e of events) {
    run += effect(e);
    after.set(e.id, run);
  }
  return { amount, paid, bonus, opening, after, closing: run };
}

/** `extra` : dépenses ajoutées, sans tiers derrière — « reste à payer ». */
export function SoldeText({ v, extra = false }: { v: number; extra?: boolean }) {
  const n = clean(v);
  if (n > 0)
    return (
      <span className="text-amber-700">
        {extra ? "reste à payer" : "on lui doit"} {fmtInt(n)}
      </span>
    );
  if (n < 0) return <span className="text-parc-800">avance {fmtInt(-n)}</span>;
  return <span>à jour</span>;
}

// ── Report d'une avance ─────────────────────────────────────────────────
// Le compte a une avance sur un contrat (payé au-delà) et « on lui doit » sur
// un autre : on reporte l'avance plutôt que de se faire rembourser. Même
// poste des deux côtés ; le bon créé (mode Report) trace l'opération.

/** Formulaire posé dans le relevé (fond déjà teinté) : filet au lieu d'un encadré. */
const FORM_BOX = "mt-3 rounded-lg bg-brand-50 p-3 ring-1 ring-inset ring-brand-100";
const FORM_INSET = "border-t border-brand-200 py-3";

export function TransferForm({
  label,
  from,
  targets,
  onDone,
  onCancel,
  inset = false,
}: {
  label: string;
  inset?: boolean;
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
    <form onSubmit={submit} className={inset ? FORM_INSET : FORM_BOX}>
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
          <Field label="Montant reporté" className="col-span-2 sm:col-span-1">
            <Input
              inputMode="decimal"
              value={amount}
              onChange={(e) => setAmount(normalizeDecimal(e.target.value))}
              className="text-right tabular-nums"
            />
          </Field>
          <Field label="Date" className="col-span-2 sm:col-span-1">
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
  inset = false,
}: {
  label: string;
  inset?: boolean;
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
    <form onSubmit={submit} className={inset ? FORM_INSET : FORM_BOX}>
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
        <Field label="Montant du bonus" className="col-span-2 sm:col-span-1">
          <Input
            inputMode="decimal"
            value={amount}
            onChange={(e) => setAmount(normalizeDecimal(e.target.value))}
            placeholder="FCFA"
            className="text-right tabular-nums"
          />
        </Field>
        <Field label="Accordé le" className="col-span-2 sm:col-span-1">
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

// ── Relevé d'un compte sur un contrat (onglet Par compte) ───────────────
// « On lui doit tant ; on a payé tant le 12/10, il reste tant ; bonus… » :
// lu de haut en bas, le dû du jour puis chaque mouvement daté avec le solde
// qui en résulte, jusqu'au solde de la ligne (celui du badge).

/** « 4 163,997 m³ diamètre × 24 000 FCFA » ; forfait ; prix absent. */
function basisText(r: ExpenseRowDTO): string {
  const b = r.basis;
  if (!b) return "Montant de la dépense";
  if (Number(b.unitPrice) === 0) return "Prix non renseigné sur la fiche du contrat";
  if (b.quantity === null) return "Forfait de la fiche du contrat";
  const q = b.unit?.startsWith("camions") ? fmtInt(b.quantity) : fmtDec3(b.quantity);
  return `${q} ${b.unit ?? ""} × ${fmtFcfa(b.unitPrice)}`;
}

function stepTitle(e: AccountEventDTO): string {
  if (e.kind === "bonus") return "Bonus accordé";
  if (e.kind === "transfer") {
    const other = e.counterpart?.contractCode ?? "un autre contrat";
    return Number(e.amount) < 0 ? `Avance reportée vers ${other}` : `Avance reçue de ${other}`;
  }
  return "Paiement";
}

function stepDetail(e: AccountEventDTO): string {
  const parts = [fmtDate(e.date)];
  if (e.voucherNumber) parts.push(`bon ${e.voucherNumber}`);
  if (e.kind === "payment" && e.method) {
    // Repris du classeur : la « référence » est le texte du mode (« Depot »,
    // « cash »), déjà cité dans la note — pas de « n° » qui le répète.
    const ref = e.reference && !HISTO_MARK.test(e.note ?? "") ? ` n° ${e.reference}` : "";
    parts.push(PAYMENT_METHOD_LABELS[e.method] + ref);
  }
  return parts.join(" · ");
}

// Trois colonnes dès md (opération, montant, solde après ; à sm l'opération
// n'avait plus que ~10rem). En dessous :
// opération et montant sur la première ligne, le détail sur toute la largeur
// (sinon il se casse mot par mot à côté du solde), puis le solde après à droite.
const STEP_GRID =
  "grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 md:grid-cols-[minmax(0,1fr)_9rem_13rem]";

function Step({
  title,
  detail,
  note,
  delta,
  after,
}: {
  title: string;
  detail: string;
  note?: string | null;
  /** Effet sur ce qu'on doit : + l'augmente (dû, bonus), − le baisse (paiement). */
  delta: number;
  after: number;
}) {
  return (
    <li className={`${STEP_GRID} py-2.5`}>
      <div className="min-w-0 font-medium text-brand-900">{title}</div>
      <div
        className={`whitespace-nowrap text-right font-semibold tabular-nums ${
          delta > 0 ? "text-amber-700" : "text-brand-900"
        }`}
      >
        {delta > 0 ? "+" : delta < 0 ? "−" : ""}
        {fmtInt(Math.abs(delta))}
      </div>
      <div className="col-span-2 min-w-0 md:col-span-1 md:col-start-1 md:row-start-2">
        <div className="text-sm tabular-nums text-brand-600">{detail}</div>
        {note && <div className="text-sm text-pretty text-brand-500">{note}</div>}
      </div>
      <div className="col-span-2 whitespace-nowrap text-right text-sm tabular-nums md:col-span-1 md:col-start-3 md:row-start-1 md:text-base">
        <SoldeText v={after} />
      </div>
    </li>
  );
}

type RowAction = "transfer" | "bonus" | null;

function ContractStatement({
  row,
  part,
  label,
  events,
  targets,
  canEdit,
  action,
  onAction,
  onTransferred,
}: {
  row: ExpenseRowDTO;
  /** Poste dans un compte à plusieurs postes (« Sous-cubage ») ; null sinon. */
  part: string | null;
  /** Compte (et poste) en clair, pour les formulaires. */
  label: string;
  /** Mouvements de ce compte sur ce contrat, du plus ancien au plus récent. */
  events: AccountEventDTO[];
  /** Lignes du même poste où il reste à payer : cibles d'un report d'avance. */
  targets: ExpenseRowDTO[];
  canEdit: boolean;
  action: RowAction;
  onAction: (a: RowAction) => void;
  onTransferred: (number: string) => void;
}) {
  const { opening, bonus, after, closing } = statement([row], events);
  const balance = clean(closing);
  const advance = Number(row.due) < 0;
  const toggle = (a: Exclude<RowAction, null>) => onAction(action === a ? null : a);

  return (
    <div className="rounded-lg bg-brand-50 px-3 ring-1 ring-inset ring-brand-100">
      <div className={`${STEP_GRID} hidden pt-2.5 text-sm text-brand-600 md:grid`}>
        <span>Opération</span>
        <span className="text-right">Montant</span>
        <span className="text-right">Solde après</span>
      </div>
      <ol className="divide-y divide-brand-100">
        <Step
          title="Dû calculé à ce jour"
          detail={basisText(row) + (bonus > 0 ? " · hors bonus" : "")}
          delta={opening}
          after={opening}
        />
        {events.map((e) => {
          const note = e.note?.replace(HISTO_MARK, "") || null;
          const fromWorkbook = !!e.note && HISTO_MARK.test(e.note);
          return (
            <Step
              key={e.id}
              title={stepTitle(e)}
              detail={stepDetail(e)}
              note={
                fromWorkbook
                  ? `Repris du classeur Numbers${note ? ` · ${note}` : ""}`
                  : note
              }
              delta={effect(e)}
              after={after.get(e.id)!}
            />
          );
        })}
        {events.length === 0 && (
          <li className="py-2.5 text-sm text-brand-600">
            Aucun paiement, report ni bonus sur ce contrat.
          </li>
        )}
      </ol>

      {/* Solde du relevé et ce qu'on peut en faire : les actions vivent ici,
          plus sur chaque ligne du tableau (2026-12-03). */}
      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-3 border-t border-brand-200 py-3">
        <div>
          <span className="block text-sm text-brand-600">
            {part ? `Solde ${part.toLowerCase()} sur ce contrat` : "Solde sur ce contrat"}
          </span>
          <span
            className={`block text-lg font-semibold tabular-nums ${
              balance > 0 ? "text-amber-700" : balance < 0 ? "text-parc-800" : "text-brand-700"
            }`}
          >
            {balance > 0
              ? `On lui doit ${fmtFcfa(balance)}`
              : balance < 0
                ? `Avance ${fmtFcfa(-balance)}`
                : "À jour"}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {canEdit && balance > 0 && (
            <Link to={`/depenses?payer=${row.contractId}`} className={buttonCls("secondary", "sm")}>
              Payer
            </Link>
          )}
          {canEdit && advance && targets.length > 0 && (
            <Button size="sm" onClick={() => toggle("transfer")} aria-expanded={action === "transfer"}>
              Reporter l'avance
            </Button>
          )}
          {canEdit && (
            <Button size="sm" onClick={() => toggle("bonus")} aria-expanded={action === "bonus"}>
              {advance ? "Passer en bonus" : "Ajouter un bonus"}
            </Button>
          )}
          <Link
            to={`/contracts/${row.contractId}`}
            className="group inline-flex min-h-touch items-center gap-1 rounded-lg px-2 text-sm font-medium text-accent-700 transition-colors hover:text-accent-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-500"
          >
            Fiche du contrat
            <IconArrowRight
              width={16}
              height={16}
              aria-hidden
              className="transition-transform duration-150 ease-out group-hover:translate-x-0.5"
            />
          </Link>
        </div>
      </div>

      {action === "transfer" && (
        <TransferForm
          inset
          label={label}
          from={row}
          targets={targets}
          onCancel={() => onAction(null)}
          onDone={(n) => {
            onAction(null);
            onTransferred(n);
          }}
        />
      )}
      {action === "bonus" && (
        <BonusForm inset label={label} row={row} onCancel={() => onAction(null)} />
      )}

      <p className="border-t border-brand-100 py-2.5 text-sm text-pretty text-brand-600">
        Le dû n'a pas de date : il suit les quantités du contrat, recalculé chaque jour. Les
        mouvements s'en déduisent dans l'ordre où ils ont eu lieu.
      </p>
    </div>
  );
}

// ── Liste des comptes (onglet Par compte) ───────────────────────────────
// Une seule surface, un compte par rangée (avant : une carte par compte). Le
// compte déplié montre ses lignes contrat × poste en grille plutôt qu'en
// <table> : alignées en colonnes dès md, sur deux lignes au téléphone (plus
// de défilement de côté), et le relevé déplié n'est dans aucun conteneur qui
// défile — les menus de ses formulaires ne sont pas rognés. Toute la rangée
// déplie le relevé : plus de boutons sur chaque ligne.

// Colonnes complètes dès md ; au téléphone, contrat | solde puis une ligne
// de détail. Classes écrites en entier (Tailwind ne lit pas les gabarits).
const ROW_GRID_1 =
  "grid-cols-[minmax(0,1fr)_auto] " +
  "lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1.35fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.1fr)]";
const ROW_GRID_2 =
  "grid-cols-[minmax(0,1fr)_auto] " +
  "lg:grid-cols-[minmax(0,1.25fr)_minmax(0,0.85fr)_minmax(0,1.35fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.1fr)]";

const FOCUS_INSET =
  "focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 " +
  "focus-visible:outline-accent-500";

/** Quantité de la ligne : « 4 163,997 m³ diamètre », « 46 camions prévus », « forfait ». */
function qtyText(r: ExpenseRowDTO): string {
  const b = r.basis;
  if (!b) return r.detail ?? "";
  if (b.quantity === null) return "forfait";
  const q = b.unit?.startsWith("camions") ? fmtInt(b.quantity) : fmtDec3(b.quantity);
  return `${q} ${b.unit ?? ""}`;
}

function bonusOf(r: ExpenseRowDTO): number {
  return r.bonuses.reduce((s, b) => s + Number(b.amount), 0);
}

function TotalRow({
  grid,
  multi,
  label,
  amount,
  paid,
  balance,
  strong = false,
}: {
  grid: string;
  multi: boolean;
  label: string;
  amount: number;
  paid: number;
  balance: number;
  strong?: boolean;
}) {
  return (
    <div
      className={`grid ${grid} items-baseline gap-x-4 px-4 py-2.5 tabular-nums ${
        strong ? "font-semibold text-brand-900" : "text-brand-800"
      }${strong && multi ? " border-t border-brand-100" : ""}`}
    >
      {/* Aligné sur le code du contrat (chevron 16px + écart). */}
      <span className={`lg:pl-[1.375rem] ${multi ? "lg:col-span-3" : "lg:col-span-2"}`}>{label}</span>
      <span className="hidden text-right lg:block">{fmtInt(amount)}</span>
      <span className="hidden text-right lg:block">{fmtInt(paid)}</span>
      <span className="text-right">
        <SoldeCell v={balance} />
      </span>
      <span className="col-span-2 text-sm font-normal text-brand-600 lg:hidden">
        dû {fmtInt(amount)} · payé {fmtInt(paid)}
      </span>
    </div>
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
  // Ligne (contrat × poste) dont le relevé est déplié (rowId), une à la fois.
  const [rowOpen, setRowOpen] = useState<string | null>(null);
  // Report ou bonus en cours de saisie dans le relevé ouvert.
  const [action, setAction] = useState<RowAction>(null);
  // Même requête que l'onglet Historique : chargée au premier relevé ouvert,
  // rafraîchie avec ["expenses"] après un bonus ou un report.
  const ledger = useQuery({
    queryKey: ["expenses", "ledger"],
    queryFn: expensesApi.ledger,
    enabled: rowOpen !== null,
  });

  function toggleRow(rowId: string) {
    setRowOpen(rowOpen === rowId ? null : rowId);
    setAction(null);
  }

  if (accounts.length === 0)
    return (
      <EmptyState>
        Aucun compte : les postes de prix des contrats (SODEFOR, Ibrahim, transport…)
        apparaissent ici dès qu'un prix est renseigné.
      </EmptyState>
    );

  return (
    <Card pad="none">
      <ul className="divide-y divide-brand-100">
        {accounts.map((a) => {
          const shown = open === a.key;
          // Compte à plusieurs postes (Ibrahim : cubage + sous-cubage) : colonne
          // Poste, sous-total par poste. Un report reste dans son poste.
          const multi = a.parts.length > 1;
          const grid = multi ? ROW_GRID_2 : ROW_GRID_1;
          const targetsOf = (r: ExpenseRowDTO) =>
            a.rows.filter((t) => t.key === r.key && Number(t.due) > 0);
          return (
            <li
              key={a.key}
              // Coins arrondis du survol, en tête et en pied de la surface.
              className="first:[&>button]:rounded-t-xl last:[&>button:last-child]:rounded-b-xl"
            >
              <button
                type="button"
                onClick={() => {
                  setOpen(shown ? null : a.key);
                  setRowOpen(null);
                  setAction(null);
                }}
                aria-expanded={shown}
                // Téléphone : nom, solde et chevron sur la 1re ligne, le détail
                // dessous sur toute la largeur ; dès sm, le solde couvre les deux lignes.
                className={`grid min-h-touch w-full grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-4 gap-y-1 px-4 py-3.5 text-left transition-colors duration-150 hover:bg-brand-50/70 ${FOCUS_INSET}`}
              >
                <span className="col-start-1 row-start-1 min-w-0 text-base font-semibold text-brand-900">
                  {a.label}
                </span>
                <span className="col-span-3 row-start-2 min-w-0 sm:col-span-1">
                  <span className="block text-sm tabular-nums text-brand-600">
                    {a.contracts} contrat{a.contracts > 1 ? "s" : ""} · dû {fmtFcfa(a.amount)} ·
                    payé {fmtFcfa(a.paid)}
                  </span>
                  {multi && (
                    <span className="block text-sm tabular-nums text-brand-600">
                      dont{" "}
                      {a.parts
                        .map((p) => `${p.label.toLowerCase()} ${fmtFcfa(p.amount)}`)
                        .join(" · ")}
                    </span>
                  )}
                </span>
                <span className="col-start-2 row-start-1 sm:row-span-2">
                  <SoldeFigure v={a.balance} />
                </span>
                <IconChevronDown
                  width={18}
                  height={18}
                  aria-hidden
                  className={`col-start-3 row-start-1 shrink-0 text-brand-500 transition-transform duration-150 sm:row-span-2${
                    shown ? " rotate-180" : ""
                  }`}
                />
              </button>

              {shown && (
                <div className="border-t border-brand-100">
                  <div
                    className={`hidden ${grid} gap-x-4 px-4 pb-1.5 pt-3 text-sm text-brand-600 lg:grid`}
                    aria-hidden
                  >
                    <span className="pl-[1.375rem]">Contrat</span>
                    {multi && <span>Poste</span>}
                    <span>Quantité</span>
                    <span className="text-right">Dû</span>
                    <span className="text-right">Payé</span>
                    <span className="text-right">Solde</span>
                  </div>
                  <ul className="divide-y divide-brand-100 border-b border-brand-200">
                    {a.rows.map((r) => {
                      const rowShown = rowOpen === r.rowId;
                      const panelId = `releve-${r.contractId}-${r.key}`;
                      const part = multi ? partOf(r.key) : null;
                      const closed = r.contractStatus === "CLOSED";
                      const bonus = bonusOf(r);
                      const qty = qtyText(r);
                      return (
                        <li key={r.rowId}>
                          <button
                            type="button"
                            onClick={() => toggleRow(r.rowId)}
                            aria-expanded={rowShown}
                            aria-controls={panelId}
                            className={`grid min-h-touch w-full ${grid} items-baseline gap-x-4 gap-y-0.5 px-4 py-2.5 text-left tabular-nums transition-colors duration-150 hover:bg-brand-50/70 ${FOCUS_INSET}`}
                          >
                            <span className="flex min-w-0 items-baseline gap-1.5">
                              <IconChevronDown
                                width={16}
                                height={16}
                                aria-hidden
                                className={`mt-1 shrink-0 self-start text-brand-500 transition-transform duration-150${
                                  rowShown ? "" : " -rotate-90"
                                }`}
                              />
                              {/* Le poste passe à la ligne d'un bloc, aligné sous le code. */}
                              <span className="flex min-w-0 flex-wrap items-baseline gap-x-1.5">
                                <span className="whitespace-nowrap font-medium text-brand-900">
                                  {r.contractCode}
                                </span>
                                {part && (
                                  <span className="whitespace-nowrap text-sm text-brand-700 lg:hidden">
                                    {part}
                                  </span>
                                )}
                                {closed && <span className="text-sm text-brand-500">clôturé</span>}
                              </span>
                            </span>
                            {multi && <span className="hidden text-brand-800 lg:block">{part}</span>}
                            <span className="hidden text-sm text-brand-600 lg:block">
                              {qty}
                              {bonus > 0 && (
                                <span className="block">dont bonus {fmtInt(bonus)}</span>
                              )}
                            </span>
                            <span className="hidden text-right text-brand-900 lg:block">
                              {fmtInt(r.amount)}
                            </span>
                            <span className="hidden text-right text-brand-900 lg:block">
                              {r.paidAmount ? fmtInt(r.paidAmount) : "—"}
                            </span>
                            <span className="text-right">
                              <SoldeCell v={Number(r.due)} />
                            </span>
                            <span className="col-span-2 pl-[1.375rem] text-sm text-brand-600 lg:hidden">
                              {qty} · dû {fmtInt(r.amount)} · payé{" "}
                              {r.paidAmount ? fmtInt(r.paidAmount) : "0"}
                            </span>
                          </button>
                          {rowShown && (
                            <div id={panelId} className="px-4 pb-3">
                              {ledger.isLoading ? (
                                <div className="space-y-2 rounded-lg bg-brand-50 p-3" aria-hidden>
                                  <SkeletonLine className="w-1/2" />
                                  <SkeletonLine className="w-3/4" />
                                  <SkeletonLine className="w-2/3" />
                                </div>
                              ) : ledger.isError || !ledger.data ? (
                                <QueryError error={ledger.error} onRetry={() => ledger.refetch()}>
                                  Impossible de charger le relevé
                                </QueryError>
                              ) : (
                                <ContractStatement
                                  row={r}
                                  part={part}
                                  label={postLabel(r.key, a.label)}
                                  events={ledger.data.filter(
                                    (e) => e.key === r.key && e.contractId === r.contractId
                                  )}
                                  targets={targetsOf(r)}
                                  canEdit={canEdit}
                                  action={action}
                                  onAction={setAction}
                                  onTransferred={onTransferred}
                                />
                              )}
                            </div>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                  {multi &&
                    a.parts.map((p) => (
                      <TotalRow
                        key={p.key}
                        grid={grid}
                        multi={multi}
                        label={`Total ${p.label.toLowerCase()}`}
                        amount={p.amount}
                        paid={p.paid}
                        balance={p.balance}
                      />
                    ))}
                  <TotalRow
                    grid={grid}
                    multi={multi}
                    label={multi ? `Total ${a.label}` : "Total"}
                    amount={a.amount}
                    paid={a.paid}
                    balance={a.balance}
                    strong
                  />
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
