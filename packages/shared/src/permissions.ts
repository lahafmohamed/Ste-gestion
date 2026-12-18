// Catalogue des permissions — une par action métier, groupées par module
// (= page de l'app). Clé `module.action`. L'API et l'interface partagent ce
// fichier : l'API s'en sert pour filtrer les routes, l'interface pour masquer
// navigation et boutons.
//
// ADMIN a tout, toujours (non modifiable). Les autres rôles portent une liste
// éditable en base (matrice), chaque utilisateur peut recevoir des ajouts ou
// retraits par rapport à son rôle.

export type PermissionAction = "view" | "create" | "edit" | "delete" | "export";

export const PERMISSION_ACTION_LABELS: Record<PermissionAction, string> = {
  view: "Voir",
  create: "Saisir",
  edit: "Modifier",
  delete: "Supprimer",
  export: "Exporter Excel",
};

export type PermissionModule = {
  key: string;
  label: string;
  /** Ce que couvre le module, pour l'écran d'administration. */
  hint: string;
  actions: readonly PermissionAction[];
  /** Libellés spécifiques quand « Saisir / Modifier » ne suffit pas. */
  actionLabels?: Partial<Record<PermissionAction, string>>;
};

export const PERMISSION_MODULES: readonly PermissionModule[] = [
  {
    key: "contracts",
    label: "Contrats",
    hint: "Fiche contrat, termes (n°, quota, administratif), clôture, suppression en cascade, export Excel. Les prix relèvent du module Finances.",
    actions: ["view", "create", "edit", "delete", "export"],
    actionLabels: { edit: "Modifier / clôturer", export: "Exporter Excel (contrat, camion)" },
  },
  {
    key: "reception",
    label: "Réception",
    hint: "Bordereau SODEFOR du camion au portail, packing list grumes.",
    actions: ["view", "create", "edit", "delete"],
    actionLabels: {
      create: "Réceptionner un camion",
      edit: "Modifier bordereau / packing",
      delete: "Supprimer un camion",
    },
  },
  {
    key: "etalage",
    label: "Étalage",
    hint: "Relevés au parc : étalage des billes et billonnage.",
    actions: ["view", "create", "edit", "delete"],
    actionLabels: {
      create: "Saisir un relevé",
      edit: "Corriger une ligne / écart",
      delete: "Supprimer ligne ou relevé",
    },
  },
  {
    key: "debitage",
    label: "Débitage",
    hint: "Sessions de sciage (billons → avivés).",
    actions: ["view", "create", "delete"],
    actionLabels: { create: "Saisir une session", delete: "Supprimer une session" },
  },
  {
    key: "stock",
    label: "Stock",
    hint: "Stock des avivés, suivi par épaisseur, sorties (livraison, vente, séchoir, menuiserie, rejets), inventaire et resciages.",
    actions: ["view", "create", "edit", "delete", "export"],
    actionLabels: {
      create: "Saisir un resciage ou une sortie",
      edit: "Saisir un inventaire (remise à zéro)",
      delete: "Supprimer un resciage, une sortie ou un inventaire",
      export: "Exporter Excel (STOCK, SUIVI)",
    },
  },
  {
    key: "fingerjoint",
    label: "Finger joint",
    hint: "Panneaux aboutés 4,5 et 2,5 cm : production du jour, ponçage, sorties, inventaire, récap mensuel. Stock à part des avivés.",
    actions: ["view", "create", "edit", "delete", "export"],
    actionLabels: {
      create: "Saisir une journée ou une sortie",
      edit: "Saisir un inventaire (remise à zéro)",
      delete: "Supprimer une saisie",
      export: "Exporter Excel (récap du mois)",
    },
  },
  {
    key: "empotage",
    label: "Empotage",
    hint: "Conteneurs d'export, lignes d'avivés, statut et plomb.",
    actions: ["view", "create", "edit", "delete"],
    actionLabels: {
      create: "Créer conteneur / ajouter lignes",
      edit: "Statut, camions, plomb",
      delete: "Supprimer conteneur / ligne",
    },
  },
  {
    key: "ventes",
    label: "Ventes",
    hint: "Ventes d'avivés (module en veille tant que le flag est coupé).",
    actions: ["view", "create", "delete"],
  },
  {
    key: "compta",
    label: "Comptabilité",
    hint: "Tiers, dûs et paiements par contrat (module en veille).",
    actions: ["view", "create", "delete"],
    actionLabels: { create: "Ajouter tiers / écriture", delete: "Supprimer une écriture" },
  },
  {
    key: "finances",
    label: "Finances",
    hint: "Ce que le contrat coûte et rapporte : paramètres de prix, frais et budgets des termes, onglet Dépenses, chiffre d'affaires et profit. Sans « Voir », l'API masque ces chiffres partout (fiche, résumé, export).",
    actions: ["view", "edit"],
    actionLabels: {
      view: "Voir prix, dépenses, CA et profit",
      edit: "Modifier les prix, ajouter / supprimer une dépense",
    },
  },
  {
    key: "depenses",
    label: "Dépenses sans montants",
    hint: "Liste des dépenses de tous les contrats — poste, quantité, date, réglée ou non — sans aucun chiffre en FCFA. Pour un compte sans Finances (Visiteur) ; avec Finances, la page Dépenses montre déjà tout.",
    actions: ["view"],
    actionLabels: { view: "Voir la liste, sans montants" },
  },
  {
    key: "caisse",
    label: "Caisse menuiserie",
    hint: "Caisse de l'atelier de menuiserie (page Dépenses) : solde, dépenses de l'atelier, approvisionnements du bureau. Montants en FCFA visibles. « Saisir » couvre les dépenses de l'atelier ; approvisionner la caisse demande en plus Finances « Modifier ».",
    actions: ["view", "edit"],
    actionLabels: {
      view: "Voir le solde et les mouvements",
      edit: "Saisir / supprimer une dépense de l'atelier",
    },
  },
  {
    key: "camions",
    label: "Camions",
    hint: "Référentiel du parc de camions (immatriculation, transporteur, chauffeur).",
    actions: ["view", "create", "edit", "delete"],
  },
  {
    key: "rapport",
    label: "Rapport",
    hint: "Synthèse journalière imprimable (module en veille).",
    actions: ["view"],
  },
] as const;

/** `users.manage` : gestion des comptes et des permissions — ADMIN seul, jamais délégué. */
export const ADMIN_ONLY_PERMISSION = "users.manage";

export type Permission = `${string}.${PermissionAction}` | typeof ADMIN_ONLY_PERMISSION;

/** Toutes les permissions déléguables (hors `users.manage`). */
export const ALL_PERMISSIONS: readonly Permission[] = PERMISSION_MODULES.flatMap((m) =>
  m.actions.map((a) => `${m.key}.${a}` as Permission),
);

const PERMISSION_SET = new Set<string>(ALL_PERMISSIONS);
export function isPermission(p: string): p is Permission {
  return PERMISSION_SET.has(p);
}

export function permissionLabel(p: string): string {
  const [mod, act] = p.split(".");
  const m = PERMISSION_MODULES.find((x) => x.key === mod);
  if (!m) return p;
  const a = act as PermissionAction;
  return `${m.label} — ${m.actionLabels?.[a] ?? PERMISSION_ACTION_LABELS[a] ?? act}`;
}

function mod(key: string, ...actions: PermissionAction[]): Permission[] {
  return actions.map((a) => `${key}.${a}` as Permission);
}
function full(key: string): Permission[] {
  const m = PERMISSION_MODULES.find((x) => x.key === key)!;
  return mod(key, ...m.actions);
}

/**
 * Matrice par défaut (PLAN §7) — semée en base à la migration, rétablissable
 * depuis l'écran d'administration. ADMIN n'y figure pas : il a tout.
 */
export const DEFAULT_ROLE_PERMISSIONS: Record<
  Exclude<"ADMIN" | "BUREAU" | "SAISIE" | "PARC" | "SCIERIE" | "EXPORT" | "VISITEUR", "ADMIN">,
  readonly Permission[]
> = {
  BUREAU: [
    ...full("contracts"),
    ...mod("reception", "view"),
    ...mod("etalage", "view"),
    ...mod("debitage", "view"),
    ...mod("stock", "view", "export"),
    ...mod("fingerjoint", "view", "export"),
    ...mod("empotage", "view"),
    ...mod("ventes", "view"),
    ...full("compta"),
    ...full("finances"),
    // Caisse de la menuiserie : le bureau l'approvisionne et la suit. Aucun
    // autre rôle ne l'a par défaut (argent) — on l'ajoute au compte du
    // menuisier depuis l'écran Utilisateurs.
    ...full("caisse"),
    ...full("camions"),
    ...full("rapport"),
  ],
  // Saisie générale : une personne tient tous les postes (contrat, réception,
  // étalage, débitage, stock, empotage). Crée et modifie le contrat (n°, quota,
  // administratif), jamais les prix ni ce que le contrat coûte ou rapporte :
  // ni Finances, ni Comptabilité, ni Ventes, ni Rapport. Ne supprime pas un
  // contrat (cascade sur tout le travail du parc).
  SAISIE: [
    ...mod("contracts", "view", "create", "edit", "export"),
    ...full("reception"),
    ...full("etalage"),
    ...full("debitage"),
    ...full("stock"),
    ...full("fingerjoint"),
    ...full("empotage"),
    ...full("camions"),
  ],
  PARC: [
    ...mod("contracts", "view"),
    ...full("reception"),
    ...full("etalage"),
    ...mod("debitage", "view"),
    ...mod("stock", "view", "export"),
    ...mod("fingerjoint", "view", "export"),
    ...full("empotage"),
    ...full("camions"),
  ],
  SCIERIE: [
    ...mod("contracts", "view"),
    ...mod("reception", "view"),
    ...mod("etalage", "view"),
    ...full("debitage"),
    ...full("stock"),
    ...full("fingerjoint"),
  ],
  EXPORT: [
    ...mod("contracts", "view", "export"),
    ...mod("stock", "view", "export"),
    ...mod("fingerjoint", "view", "export"),
    ...full("ventes"),
    ...full("empotage"),
    ...mod("compta", "view"),
    ...full("rapport"),
  ],
  // Visiteur : regarde tout le parc, ne touche à rien, ne voit aucun prix.
  // Lecture seule partout, mais tous les exports Excel : stock (STOCK, SUIVI),
  // finger joint, contrat, camion, débitage, conteneur. L'export contrat ne
  // sort les FCFA qu'avec `finances.view` (feuille Comptes : `compta.view`),
  // les autres n'en portent pas. Les dépenses lui arrivent sans montants
  // (`depenses.view`). Ni Finances, ni Comptabilité (comptes des tiers), ni
  // Ventes (prix de vente à la ligne), ni Rapport.
  VISITEUR: [
    ...mod("contracts", "view", "export"),
    ...mod("reception", "view"),
    ...mod("etalage", "view"),
    ...mod("debitage", "view"),
    ...mod("stock", "view", "export"),
    ...mod("fingerjoint", "view", "export"),
    ...mod("empotage", "view"),
    ...mod("camions", "view"),
    ...mod("depenses", "view"),
  ],
};

/** Permissions effectives : rôle ∪ ajouts − retraits ; ADMIN = tout. */
export function effectivePermissions(
  role: string,
  rolePermissions: readonly string[],
  granted: readonly string[] = [],
  revoked: readonly string[] = [],
): Permission[] {
  if (role === "ADMIN") return [...ALL_PERMISSIONS, ADMIN_ONLY_PERMISSION];
  const set = new Set<string>(rolePermissions);
  for (const p of granted) set.add(p);
  for (const p of revoked) set.delete(p);
  return ALL_PERMISSIONS.filter((p) => set.has(p));
}

/**
 * Champs du contrat réservés à `finances.view` : l'API les renvoie à `null`
 * aux comptes qui ne l'ont pas (un compte de saisie voit le n°, le quota et
 * l'administratif, jamais les prix ni ce que rapporte le contrat), et refuse
 * de les modifier sans `finances.edit`.
 */
export const FINANCE_CONTRACT_FIELDS = [
  "sodeforPrice",
  "ibrahimPrice",
  "transportPrice",
  "cubagePrice",
  "companyPrice",
  "exportPrice",
  "sellingPriceUsd",
  "usdCfaRate",
  "oneInchPrice",
  "feeSodeforR",
  "feeSodeforPlus",
  "feeReforestation",
  "woodBudget",
  "companyBudget",
  "exportBudget",
  "expectedProfit",
  "sodeforPartyId",
  "cubagePartyId",
  "transportPartyId",
] as const;

/** Champs argent du résumé / de la vue liste, masqués de la même façon. */
export const FINANCE_SUMMARY_FIELDS = [
  "salesRevenueCfa",
  "fullCost",
  "totalPaid",
  "balance",
  "profitEstimate",
] as const;
