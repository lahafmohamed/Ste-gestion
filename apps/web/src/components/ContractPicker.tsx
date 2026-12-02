import type { ContractDTO } from "@ste/shared";
import SelectField from "./ui/SelectField";

/** Code décroissant : le plus récent en tête, la suite se lit dans l'ordre
    (l'API rend l'ordre de création, où un contrat importé tombe n'importe où). */
export function byCodeDesc(a: ContractDTO, b: ContractDTO) {
  return b.code.localeCompare(a.code, "fr", { numeric: true });
}

type Props = {
  contracts: ContractDTO[];
  value: string | null;
  onChange: (id: string | null) => void;
  /** Libellé du « aucun » : « Tous les contrats » là où la vue globale existe. */
  emptyLabel?: string;
};

export default function ContractPicker({
  contracts,
  value,
  onChange,
  emptyLabel = "— Choisir —",
}: Props) {
  // Un contrat clôturé n'a plus rien à saisir : hors de la liste. Seule
  // exception, celui déjà choisi (mémorisé, ou ouvert depuis le tableau de
  // bord) — sinon le déclencheur afficherait « Tous les contrats » au-dessus
  // d'une page qui montre ce contrat. Il se consulte depuis la page Contrats.
  const listed = contracts
    .filter((c) => c.status === "OPEN" || c.id === value)
    .sort(byCodeDesc);
  if (listed.length === 0) return null;
  return (
    <div className="flex items-center gap-2 text-sm">
      {/* Téléphone : le libellé cède sa place au sélecteur (nom accessible conservé). */}
      <span className="hidden shrink-0 text-brand-600 sm:inline">Contrat</span>
      <SelectField
        value={value ?? ""}
        onChange={(id) => onChange(id || null)}
        width="auto"
        aria-label="Contrat courant"
        placeholder={emptyLabel}
        options={listed.map((c) => ({
          value: c.id,
          label: c.code,
          hint: c.status === "CLOSED" ? "clôturé" : undefined,
        }))}
      />
    </div>
  );
}
