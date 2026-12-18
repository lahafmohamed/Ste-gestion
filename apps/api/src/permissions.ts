import type { Prisma } from "@prisma/client";
import {
  ADMIN_ONLY_PERMISSION,
  effectivePermissions,
  type Permission,
  type RolePermissionsDTO,
  type UserRole,
} from "@ste/shared";
import { prisma } from "./prisma.js";

// ── Route → permission ──────────────────────────────────────────────────
// Première règle qui matche (méthode + chemin sans query). Une route absente
// de la table est libre pour tout utilisateur connecté (lectures partagées :
// /contracts, /trucks, /production-runs…, dont toutes les pages ont besoin).
// Toute ÉCRITURE doit avoir une règle : le hook refuse une écriture non listée
// plutôt que de la laisser passer (le trou qu'avaient /logs et /resaws).

type Rule = {
  method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE" | "*";
  pattern: RegExp;
  permission: Permission;
};

const ID = "[^/]+";

const RULES: Rule[] = [
  // Administration — ADMIN seul.
  { method: "*", pattern: /^\/users(\/|$)/, permission: ADMIN_ONLY_PERMISSION },
  { method: "*", pattern: /^\/permissions(\/|$)/, permission: ADMIN_ONLY_PERMISSION },

  // Lectures sensibles (argent, comptes) — gardées par le « Voir » du module.
  { method: "GET", pattern: new RegExp(`^/contracts/${ID}/accounts$`), permission: "compta.view" },
  {
    method: "GET",
    pattern: new RegExp(`^/contracts/${ID}/account-suggestions$`),
    permission: "compta.view",
  },
  { method: "GET", pattern: new RegExp(`^/contracts/${ID}/expenses$`), permission: "finances.view" },
  { method: "GET", pattern: /^\/expenses$/, permission: "finances.view" },
  // Mêmes dépenses sans un chiffre en FCFA (compte Visiteur).
  { method: "GET", pattern: /^\/expense-items$/, permission: "depenses.view" },
  { method: "GET", pattern: /^\/expense-ledger$/, permission: "finances.view" },
  { method: "GET", pattern: /^\/payment-vouchers$/, permission: "finances.view" },
  // Caisse de la menuiserie et dépenses du bureau hors contrat : des FCFA.
  { method: "GET", pattern: /^\/caisse$/, permission: "caisse.view" },
  { method: "GET", pattern: /^\/office-expenses$/, permission: "finances.view" },
  { method: "GET", pattern: /^\/parties(\/|$)/, permission: "compta.view" },
  { method: "GET", pattern: /^\/account-entries(\/|$)/, permission: "compta.view" },
  { method: "GET", pattern: /^\/sales(\/|$)/, permission: "ventes.view" },
  {
    method: "GET",
    pattern: new RegExp(`^/contracts/${ID}/daily-report$`),
    permission: "rapport.view",
  },
  { method: "GET", pattern: /\/export\.xlsx$/, permission: "contracts.export" },

  // Import Excel : aperçu = lecture ; application = vérifiée feuille par
  // feuille dans le service (étalage / débitage / empotage / réception).
  { method: "POST", pattern: /^\/imports\/(preview|apply)$/, permission: "contracts.view" },

  // Contrats
  { method: "POST", pattern: /^\/contracts$/, permission: "contracts.create" },
  { method: "PATCH", pattern: new RegExp(`^/contracts/${ID}$`), permission: "contracts.edit" },
  { method: "DELETE", pattern: new RegExp(`^/contracts/${ID}$`), permission: "contracts.delete" },

  // Réception (camions)
  {
    method: "POST",
    pattern: new RegExp(`^/trucks/${ID}/measurements$`),
    permission: "etalage.create",
  },
  { method: "POST", pattern: /^\/trucks$/, permission: "reception.create" },
  { method: "PATCH", pattern: new RegExp(`^/trucks/${ID}$`), permission: "reception.edit" },
  { method: "DELETE", pattern: new RegExp(`^/trucks/${ID}$`), permission: "reception.delete" },

  // Étalage (relevés, lignes)
  {
    method: "POST",
    pattern: new RegExp(`^/measurements/${ID}/logs$`),
    permission: "etalage.create",
  },
  { method: "DELETE", pattern: new RegExp(`^/measurements/${ID}$`), permission: "etalage.delete" },
  { method: "PATCH", pattern: new RegExp(`^/logs/${ID}$`), permission: "etalage.edit" },
  { method: "DELETE", pattern: new RegExp(`^/logs/${ID}$`), permission: "etalage.delete" },

  // Débitage
  { method: "POST", pattern: /^\/production-runs$/, permission: "debitage.create" },
  {
    method: "DELETE",
    pattern: new RegExp(`^/production-runs/${ID}$`),
    permission: "debitage.delete",
  },

  // Stock (resciages, inventaires, sorties, classeurs STOCK / SUIVI)
  { method: "POST", pattern: /^\/resaws$/, permission: "stock.create" },
  { method: "DELETE", pattern: new RegExp(`^/resaws/${ID}$`), permission: "stock.delete" },
  { method: "GET", pattern: /^\/stock\/(stock|suivi)\.xlsx$/, permission: "stock.export" },
  // Inventaire (stock.edit) ou sortie (stock.create / stock.delete) : le type
  // est dans le corps ou en base, la route vérifie la bonne permission.
  { method: "POST", pattern: /^\/stock\/movements$/, permission: "stock.view" },
  { method: "DELETE", pattern: new RegExp(`^/stock/movements/${ID}$`), permission: "stock.view" },
  { method: "POST", pattern: /^\/stock\/import\/(preview|apply)$/, permission: "stock.view" },

  // Finger joint (panneaux). Lecture gardée : rien d'autre n'en a besoin.
  // Journée / sortie (create, delete) ou inventaire (edit) : le type est dans
  // le corps ou en base, la route vérifie la bonne permission.
  { method: "GET", pattern: /^\/finger-joint$/, permission: "fingerjoint.view" },
  { method: "GET", pattern: /^\/finger-joint\/recap\.xlsx$/, permission: "fingerjoint.export" },
  { method: "POST", pattern: /^\/finger-joint\/movements$/, permission: "fingerjoint.view" },
  {
    method: "DELETE",
    pattern: new RegExp(`^/finger-joint/movements/${ID}$`),
    permission: "fingerjoint.view",
  },

  // Empotage
  { method: "POST", pattern: /^\/containers$/, permission: "empotage.create" },
  {
    method: "POST",
    pattern: new RegExp(`^/containers/${ID}/items$`),
    permission: "empotage.create",
  },
  { method: "PATCH", pattern: new RegExp(`^/containers/${ID}$`), permission: "empotage.edit" },
  { method: "DELETE", pattern: new RegExp(`^/containers/${ID}$`), permission: "empotage.delete" },
  {
    method: "DELETE",
    pattern: new RegExp(`^/container-items/${ID}$`),
    permission: "empotage.delete",
  },

  // Ventes
  { method: "POST", pattern: /^\/sales$/, permission: "ventes.create" },
  { method: "DELETE", pattern: new RegExp(`^/sales/${ID}$`), permission: "ventes.delete" },

  // Comptabilité
  { method: "POST", pattern: /^\/parties$/, permission: "compta.create" },
  { method: "POST", pattern: /^\/account-entries$/, permission: "compta.create" },
  { method: "DELETE", pattern: new RegExp(`^/parties/${ID}$`), permission: "compta.delete" },
  {
    method: "DELETE",
    pattern: new RegExp(`^/account-entries/${ID}$`),
    permission: "compta.delete",
  },
  // Dépenses du contrat (calculées + ajoutées) — module Finances.
  { method: "POST", pattern: /^\/contract-expenses$/, permission: "finances.edit" },
  { method: "POST", pattern: /^\/payment-vouchers$/, permission: "finances.edit" },
  { method: "POST", pattern: /^\/expense-transfers$/, permission: "finances.edit" },
  { method: "POST", pattern: /^\/expense-bonuses$/, permission: "finances.edit" },
  {
    method: "DELETE",
    pattern: new RegExp(`^/expense-bonuses/${ID}$`),
    permission: "finances.edit",
  },
  {
    method: "DELETE",
    pattern: new RegExp(`^/payment-vouchers/${ID}$`),
    permission: "finances.edit",
  },
  {
    method: "DELETE",
    pattern: new RegExp(`^/contract-expenses/${ID}$`),
    permission: "finances.edit",
  },

  // Caisse de la menuiserie : `caisse.edit` pour une dépense de l'atelier ; un
  // approvisionnement (type dans le corps ou en base) demande en plus
  // `finances.edit`, vérifié dans la route.
  { method: "POST", pattern: /^\/caisse\/movements$/, permission: "caisse.edit" },
  {
    method: "DELETE",
    pattern: new RegExp(`^/caisse/movements/${ID}$`),
    permission: "caisse.edit",
  },
  // Dépenses du bureau hors contrat — module Finances.
  { method: "POST", pattern: /^\/office-expenses$/, permission: "finances.edit" },
  {
    method: "DELETE",
    pattern: new RegExp(`^/office-expenses/${ID}$`),
    permission: "finances.edit",
  },

  // Camions (référentiel)
  { method: "POST", pattern: /^\/vehicles$/, permission: "camions.create" },
  { method: "PATCH", pattern: new RegExp(`^/vehicles/${ID}$`), permission: "camions.edit" },
  { method: "DELETE", pattern: new RegExp(`^/vehicles/${ID}$`), permission: "camions.delete" },
];

/** Permission requise pour (méthode, chemin) ; `null` = libre pour tout connecté. */
export function requiredPermission(method: string, path: string): Permission | null {
  // HEAD = GET sans corps (route exposée d'office par Fastify) : même règle.
  const up = method.toUpperCase();
  const m = up === "HEAD" ? "GET" : up;
  for (const r of RULES) {
    if ((r.method === "*" || r.method === m) && r.pattern.test(path)) return r.permission;
  }
  return null;
}

// ── Caches ──────────────────────────────────────────────────────────────
// Une seule instance API (systemd) : cache mémoire, invalidé par les routes
// d'écriture. Les utilisateurs sont relus au plus toutes les 30 s pour que
// désactivation / changement de rôle prennent effet sans attendre l'expiration
// du JWT (12 h).

let roleMatrix: RolePermissionsDTO | null = null;

export async function getRoleMatrix(): Promise<RolePermissionsDTO> {
  if (roleMatrix) return roleMatrix;
  const rows = await prisma.rolePermission.findMany();
  const m: RolePermissionsDTO = {
    BUREAU: [],
    SAISIE: [],
    PARC: [],
    SCIERIE: [],
    EXPORT: [],
    VISITEUR: [],
  };
  for (const r of rows) {
    if (r.role === "ADMIN") continue;
    m[r.role].push(r.permission as Permission);
  }
  roleMatrix = m;
  return m;
}

export function invalidateRoleMatrix() {
  roleMatrix = null;
}

export async function setRolePermissions(
  role: Exclude<UserRole, "ADMIN">,
  permissions: Permission[],
) {
  await prisma.$transaction([
    prisma.rolePermission.deleteMany({ where: { role } }),
    prisma.rolePermission.createMany({
      data: permissions.map((permission) => ({ role, permission })),
      skipDuplicates: true,
    }),
  ]);
  invalidateRoleMatrix();
}

type CachedUser = {
  id: string;
  role: UserRole;
  active: boolean;
  permissionsGranted: string[];
  permissionsRevoked: string[];
};

const USER_TTL_MS = 30_000;
const userCache = new Map<string, { at: number; u: CachedUser | null }>();

export async function getCachedUser(id: string): Promise<CachedUser | null> {
  const hit = userCache.get(id);
  if (hit && Date.now() - hit.at < USER_TTL_MS) return hit.u;
  const u = await prisma.user.findUnique({
    where: { id },
    select: {
      id: true,
      role: true,
      active: true,
      permissionsGranted: true,
      permissionsRevoked: true,
    },
  });
  userCache.set(id, { at: Date.now(), u: u as CachedUser | null });
  return u as CachedUser | null;
}

export function invalidateUser(id?: string) {
  if (id) userCache.delete(id);
  else userCache.clear();
}

/** Permissions effectives d'un utilisateur (rôle ∪ ajouts − retraits). */
export async function permissionsFor(u: {
  role: UserRole;
  permissionsGranted: string[];
  permissionsRevoked: string[];
}): Promise<Permission[]> {
  if (u.role === "ADMIN") return effectivePermissions("ADMIN", []);
  const matrix = await getRoleMatrix();
  return effectivePermissions(u.role, matrix[u.role], u.permissionsGranted, u.permissionsRevoked);
}

/**
 * L'utilisateur (déjà authentifié par le hook) a-t-il cette permission ?
 * Pour les routes qui filtrent leur réponse au lieu de la refuser : la fiche
 * contrat se lit sans `finances.view`, mais sans les prix.
 */
export async function userHas(userId: string, permission: Permission): Promise<boolean> {
  const u = await getCachedUser(userId);
  if (!u) return false;
  if (u.role === "ADMIN") return true;
  return (await permissionsFor(u)).includes(permission);
}

/** Sélection Prisma d'un utilisateur pour le DTO (sans le hash). */
export const userSelect = {
  id: true,
  name: true,
  email: true,
  role: true,
  active: true,
  createdAt: true,
  permissionsGranted: true,
  permissionsRevoked: true,
} satisfies Prisma.UserSelect;

export type UserRow = Prisma.UserGetPayload<{ select: typeof userSelect }>;

export async function toUserDTO(u: UserRow) {
  return { ...u, permissions: await permissionsFor(u) };
}
