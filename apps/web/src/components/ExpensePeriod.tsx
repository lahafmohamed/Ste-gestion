import SelectField from "./ui/SelectField";

// Filtre de période commun aux onglets « Caisse menuiserie » et « Bureau
// (hors contrat) » de la page Dépenses : un mois (AAAA-MM), ou tout ("").

export function currentMonth(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

/** « décembre 2026 » */
export function monthLabel(m: string): string {
  const [y, mo] = m.split("-").map(Number);
  return new Date(y, mo - 1, 1).toLocaleDateString("fr-FR", { month: "long", year: "numeric" });
}

/** Date saisie (AAAA-MM-JJ) → midi local : le jour ne glisse pas en UTC. */
export function dateAtNoon(iso: string): Date {
  return new Date(`${iso}T12:00:00`);
}

export function PeriodSelect({
  value,
  onChange,
  months,
}: {
  /** Mois affiché ; "" = toutes les périodes. */
  value: string;
  onChange: (month: string) => void;
  /** Mois ayant des lignes (API) ; le mois en cours et le mois affiché s'y ajoutent. */
  months: string[];
}) {
  const all = [...new Set([currentMonth(), ...(value ? [value] : []), ...months])]
    .sort()
    .reverse();
  return (
    <SelectField
      width="auto"
      value={value}
      onChange={onChange}
      options={all.map((m) => {
        const l = monthLabel(m);
        return { value: m, label: l.charAt(0).toUpperCase() + l.slice(1) };
      })}
      placeholder="Toutes les périodes"
      aria-label="Période"
    />
  );
}
