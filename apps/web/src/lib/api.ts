import type {
  AccountEntryCreateInput,
  AccountEntryDTO,
  AccountEventDTO,
  AccountSuggestionDTO,
  ContractAccountDTO,
  ContractDTO,
  ContractCreateInput,
  ContainerCreateInput,
  ContainerDTO,
  ContainerItemsAddInput,
  ContainerUpdateInput,
  ContractOverviewDTO,
  ContractSummaryDTO,
  ContractExpenseCreateInput,
  ContractExpenseDTO,
  ContractExpensesDTO,
  CaisseDTO,
  CashMovementCreateInput,
  OfficeExpenseCreateInput,
  OfficeExpensesDTO,
  ExpenseBonusCreateInput,
  ExpenseItemDTO,
  ExpenseRowDTO,
  ExpenseTransferInput,
  PaymentVoucherCreateInput,
  PaymentVoucherDTO,
  ContractUpdateInput,
  DailyReportDTO,
  FingerJointMonthDTO,
  FingerJointMovementCreateInput,
  FingerJointMovementDTO,
  LoginInput,
  LoginResponse,
  ParcOverviewDTO,
  ParcTruckDTO,
  SawnInventoryRowDTO,
  StockImportApplyInput,
  StockImportPreviewDTO,
  StockImportPreviewInput,
  StockLedgerDTO,
  StockMovementCreateInput,
  StockMovementDTO,
  StockSummaryDTO,
  TruckStatDTO,
  UserCreateInput,
  UserDTO,
  UserUpdateInput,
  PartyCreateInput,
  PartyDTO,
  RolePermissionsDTO,
  RolePermissionsUpdateInput,
  UserRole,
  LogUpdateInput,
  MeasurementCreateInput,
  MeasurementDTO,
  TruckUpdateInput,
  ContractCuttingDTO,
  ProductionRunCreateInput,
  ProductionRunDTO,
  ResawOpCreateInput,
  ResawOpDTO,
  ImportApplyDTO,
  ImportApplyInput,
  ImportBatchDTO,
  ImportPreviewDTO,
  ImportPreviewInput,
  SaleCreateInput,
  SaleDTO,
  TruckCreateInput,
  TruckDTO,
  VehicleCreateInput,
  VehicleDTO,
  VehicleUpdateInput,
} from "@ste/shared";

import { clearSession, getToken } from "./auth";

const BASE = "/api";

/** Query string sans les paramètres vides (« tous contrats » = pas de filtre). */
const qs = (params: Record<string, string | undefined>) => {
  const entries = Object.entries(params).filter(([, v]) => v) as [string, string][];
  const s = new URLSearchParams(entries).toString();
  return s ? "?" + s : "";
};

async function req<T>(
  path: string,
  init?: RequestInit,
  opts?: { authRedirect?: boolean }
): Promise<T> {
  const token = getToken();
  // Content-Type JSON seulement si body présent : un DELETE sans body + en-tête
  // application/json déclenche FST_ERR_CTP_EMPTY_JSON_BODY (400) côté Fastify.
  const res = await fetch(BASE + path, {
    ...init,
    headers: {
      ...(init?.body != null ? { "Content-Type": "application/json" } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...init?.headers,
    },
  });
  if (res.status === 401 && opts?.authRedirect !== false) {
    clearSession();
    window.location.href = "/";
    throw new Error("Session expirée");
  }
  if (!res.ok) {
    let msg = `Erreur ${res.status}`;
    try {
      const body = await res.json();
      if (typeof body?.error === "string") msg = body.error;
    } catch {
      /* ignore */
    }
    throw new Error(msg);
  }
  if (res.status === 204) return undefined as T;
  return res.json() as Promise<T>;
}

/** Télécharge un fichier authentifié (blob → clic). */
export async function downloadFile(path: string, filename: string): Promise<void> {
  const token = getToken();
  const res = await fetch(BASE + path, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  if (!res.ok) throw new Error(`Erreur ${res.status}`);
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export const authApi = {
  login: (data: LoginInput) =>
    req<LoginResponse>(
      "/auth/login",
      { method: "POST", body: JSON.stringify(data) },
      { authRedirect: false }
    ),
  me: () => req<UserDTO>("/auth/me"),
};

export const usersApi = {
  list: () => req<UserDTO[]>("/users"),
  create: (data: UserCreateInput) =>
    req<UserDTO>("/users", { method: "POST", body: JSON.stringify(data) }),
  update: (id: string, data: UserUpdateInput) =>
    req<UserDTO>(`/users/${id}`, { method: "PATCH", body: JSON.stringify(data) }),
};

export const permissionsApi = {
  roles: () => req<RolePermissionsDTO>("/permissions/roles"),
  setRole: (role: Exclude<UserRole, "ADMIN">, data: RolePermissionsUpdateInput) =>
    req<RolePermissionsDTO>(`/permissions/roles/${role}`, {
      method: "PUT",
      body: JSON.stringify(data),
    }),
  resetRole: (role: Exclude<UserRole, "ADMIN">) =>
    req<RolePermissionsDTO>(`/permissions/roles/${role}/reset`, { method: "POST" }),
};

export const contractsApi = {
  list: () => req<ContractDTO[]>("/contracts"),
  get: (id: string) => req<ContractDTO>(`/contracts/${id}`),
  create: (data: ContractCreateInput) =>
    req<ContractDTO>("/contracts", {
      method: "POST",
      body: JSON.stringify(data),
    }),
  update: (id: string, data: ContractUpdateInput) =>
    req<ContractDTO>(`/contracts/${id}`, {
      method: "PATCH",
      body: JSON.stringify(data),
    }),
  remove: (id: string) =>
    req<void>(`/contracts/${id}`, { method: "DELETE" }),
  /** Vue liste de tous les contrats en une requête (voir ContractOverviewDTO). */
  overview: () => req<ContractOverviewDTO[]>("/contracts/overview"),
  summary: (id: string) => req<ContractSummaryDTO>(`/contracts/${id}/summary`),
  truckStats: (id: string) => req<TruckStatDTO[]>(`/contracts/${id}/truck-stats`),
  dailyReport: (id: string, date: string) =>
    req<DailyReportDTO>(`/contracts/${id}/daily-report?date=${date}`),
};

export const dashboardApi = {
  /** Camions sur parc par étape (à étaler, à billonner, à scier), tous contrats. */
  parc: () => req<ParcOverviewDTO>("/dashboard/parc"),
};

// Stock général : tous contrats confondus. `contractId` ne sert qu'aux vues
// par contrat (fiche contrat) — la page Stock n'en passe pas.
// Finger joint : panneaux aboutés, stock à part des avivés.
export const fingerJointApi = {
  month: (month?: string) => req<FingerJointMonthDTO>("/finger-joint" + qs({ month })),
  createMovement: (data: FingerJointMovementCreateInput) =>
    req<FingerJointMovementDTO>("/finger-joint/movements", {
      method: "POST",
      body: JSON.stringify(data),
    }),
  deleteMovement: (id: string) => req<void>(`/finger-joint/movements/${id}`, { method: "DELETE" }),
};

export const stockApi = {
  summary: (contractId?: string) => req<StockSummaryDTO>("/stock/summary" + qs({ contractId })),
  sawnInventory: (contractId?: string) =>
    req<SawnInventoryRowDTO[]>("/stock/sawn-inventory" + qs({ contractId })),
  /** Camions ayant encore des billons au parc. */
  parc: (contractId?: string) => req<ParcTruckDTO[]>("/stock/parc" + qs({ contractId })),
  /** Suivi par épaisseur : une ligne par mouvement depuis le dernier inventaire. */
  ledger: () => req<StockLedgerDTO>("/stock/ledger"),
  movements: () => req<StockMovementDTO[]>("/stock/movements"),
  createMovement: (data: StockMovementCreateInput) =>
    req<StockMovementDTO>("/stock/movements", { method: "POST", body: JSON.stringify(data) }),
  deleteMovement: (id: string) => req<void>(`/stock/movements/${id}`, { method: "DELETE" }),
  importPreview: (data: StockImportPreviewInput) =>
    req<StockImportPreviewDTO>("/stock/import/preview", {
      method: "POST",
      body: JSON.stringify(data),
    }),
  importApply: (data: StockImportApplyInput) =>
    req<StockMovementDTO>("/stock/import/apply", { method: "POST", body: JSON.stringify(data) }),
};

export type SawStage = "A_SCIER" | "A_BILLONNER" | "A_ETALER" | "FINI";
export type SawingBoardRow = {
  id: string;
  contractId: string;
  registration: string;
  deliveryNote: string | null;
  arrivedAt: string;
  stage: SawStage;
  total: number; // billons mesurés (girth)
  sawn: number; // billons passés à la scie
};

export const trucksApi = {
  /** Tous contrats confondus — vue « parc entier » de la réception. */
  list: () => req<TruckDTO[]>("/trucks"),
  listByContract: (contractId: string) =>
    req<TruckDTO[]>(`/trucks?contractId=${encodeURIComponent(contractId)}`),
  get: (id: string) => req<TruckDTO>(`/trucks/${id}`),
  /** Étape de chaque camion (à scier, à étaler…), calculée par l'API — léger. */
  sawingBoard: (contractId?: string) =>
    req<SawingBoardRow[]>("/trucks/sawing-board" + qs({ contractId })),
  create: (data: TruckCreateInput) =>
    req<TruckDTO>("/trucks", { method: "POST", body: JSON.stringify(data) }),
  update: (id: string, data: TruckUpdateInput) =>
    req<TruckDTO>(`/trucks/${id}`, { method: "PATCH", body: JSON.stringify(data) }),
  remove: (id: string) => req<void>(`/trucks/${id}`, { method: "DELETE" }),
  addMeasurement: (truckId: string, data: MeasurementCreateInput) =>
    req<MeasurementDTO>(`/trucks/${truckId}/measurements`, {
      method: "POST",
      body: JSON.stringify(data),
    }),
  appendMeasurement: (measurementId: string, data: MeasurementCreateInput) =>
    req<MeasurementDTO>(`/measurements/${measurementId}/logs`, {
      method: "POST",
      body: JSON.stringify(data),
    }),
  removeMeasurement: (id: string) =>
    req<void>(`/measurements/${id}`, { method: "DELETE" }),
  updateLog: (id: string, data: LogUpdateInput) =>
    req<MeasurementDTO>(`/logs/${id}`, { method: "PATCH", body: JSON.stringify(data) }),
  removeLog: (id: string) => req<void>(`/logs/${id}`, { method: "DELETE" }),
};

/** Parc de camions — le référentiel où la réception choisit l'immatriculation. */
export const vehiclesApi = {
  list: () => req<VehicleDTO[]>("/vehicles"),
  create: (data: VehicleCreateInput) =>
    req<VehicleDTO>("/vehicles", { method: "POST", body: JSON.stringify(data) }),
  update: (id: string, data: VehicleUpdateInput) =>
    req<VehicleDTO>(`/vehicles/${id}`, { method: "PATCH", body: JSON.stringify(data) }),
  remove: (id: string) => req<void>(`/vehicles/${id}`, { method: "DELETE" }),
};

export const accountsApi = {
  parties: () => req<PartyDTO[]>("/parties"),
  createParty: (data: PartyCreateInput) =>
    req<PartyDTO>("/parties", { method: "POST", body: JSON.stringify(data) }),
  byContract: (contractId: string) =>
    req<ContractAccountDTO[]>(`/contracts/${contractId}/accounts`),
  addEntry: (data: AccountEntryCreateInput) =>
    req<AccountEntryDTO>("/account-entries", {
      method: "POST",
      body: JSON.stringify(data),
    }),
  removeEntry: (id: string) =>
    req<void>(`/account-entries/${id}`, { method: "DELETE" }),
  suggestions: (contractId: string) =>
    req<AccountSuggestionDTO[]>(`/contracts/${contractId}/account-suggestions`),
};

/** Dépenses du contrat : lignes calculées (prix × quantités) + dépenses ajoutées. */
export const expensesApi = {
  byContract: (contractId: string) =>
    req<ContractExpensesDTO>(`/contracts/${contractId}/expenses`),
  add: (data: ContractExpenseCreateInput) =>
    req<ContractExpenseDTO>("/contract-expenses", {
      method: "POST",
      body: JSON.stringify(data),
    }),
  remove: (id: string) => req<void>(`/contract-expenses/${id}`, { method: "DELETE" }),
  /** Toutes les dépenses, tous contrats (page Dépenses). */
  all: () => req<ExpenseRowDTO[]>("/expenses"),
  /** Mêmes dépenses sans aucun montant (compte Visiteur, `depenses.view`). */
  items: () => req<ExpenseItemDTO[]>("/expense-items"),
  /** Relevé daté des comptes : règlements, reports, bonus (page Comptes). */
  ledger: () => req<AccountEventDTO[]>("/expense-ledger"),
  /** Bonus accordé sur un poste calculé : s'ajoute à son dû. */
  addBonus: (data: ExpenseBonusCreateInput) =>
    req<{ id: string }>("/expense-bonuses", { method: "POST", body: JSON.stringify(data) }),
  removeBonus: (id: string) => req<void>(`/expense-bonuses/${id}`, { method: "DELETE" }),
};

/** Bons de paiement : un contrat, plusieurs de ses dépenses réglées d'un coup. */
/** Caisse de la menuiserie : solde, approvisionnements du bureau, dépenses de l'atelier. */
export const caisseApi = {
  get: (month?: string) => req<CaisseDTO>("/caisse" + qs({ month })),
  createMovement: (data: CashMovementCreateInput) =>
    req<{ id: string }>("/caisse/movements", { method: "POST", body: JSON.stringify(data) }),
  deleteMovement: (id: string) => req<void>(`/caisse/movements/${id}`, { method: "DELETE" }),
};

/** Dépenses du bureau hors contrat (frais généraux). */
export const officeExpensesApi = {
  list: (month?: string) => req<OfficeExpensesDTO>("/office-expenses" + qs({ month })),
  create: (data: OfficeExpenseCreateInput) =>
    req<{ id: string }>("/office-expenses", { method: "POST", body: JSON.stringify(data) }),
  remove: (id: string) => req<void>(`/office-expenses/${id}`, { method: "DELETE" }),
};

export const vouchersApi = {
  list: () => req<PaymentVoucherDTO[]>("/payment-vouchers"),
  create: (data: PaymentVoucherCreateInput) =>
    req<{ id: string; number: string }>("/payment-vouchers", {
      method: "POST",
      body: JSON.stringify(data),
    }),
  remove: (id: string) => req<void>(`/payment-vouchers/${id}`, { method: "DELETE" }),
  /** Report d'un trop-payé d'un contrat vers un autre (même compte). */
  transfer: (data: ExpenseTransferInput) =>
    req<{ id: string; number: string }>("/expense-transfers", {
      method: "POST",
      body: JSON.stringify(data),
    }),
};

export const salesApi = {
  listByContract: (contractId: string) =>
    req<SaleDTO[]>(`/sales?contractId=${encodeURIComponent(contractId)}`),
  get: (id: string) => req<SaleDTO>(`/sales/${id}`),
  create: (data: SaleCreateInput) =>
    req<SaleDTO>("/sales", { method: "POST", body: JSON.stringify(data) }),
  remove: (id: string) => req<void>(`/sales/${id}`, { method: "DELETE" }),
};

export const containersApi = {
  list: (contractId?: string) => req<ContainerDTO[]>("/containers" + qs({ contractId })),
  get: (id: string) => req<ContainerDTO>(`/containers/${id}`),
  create: (data: ContainerCreateInput) =>
    req<ContainerDTO>("/containers", { method: "POST", body: JSON.stringify(data) }),
  update: (id: string, data: ContainerUpdateInput) =>
    req<ContainerDTO>(`/containers/${id}`, { method: "PATCH", body: JSON.stringify(data) }),
  remove: (id: string) => req<void>(`/containers/${id}`, { method: "DELETE" }),
  addItems: (id: string, data: ContainerItemsAddInput) =>
    req<ContainerDTO>(`/containers/${id}/items`, {
      method: "POST",
      body: JSON.stringify(data),
    }),
  removeItem: (id: string) =>
    req<void>(`/container-items/${id}`, { method: "DELETE" }),
};

export const productionApi = {
  list: (filter?: { contractId?: string; truckId?: string }) =>
    req<ProductionRunDTO[]>("/production-runs" + qs({ ...filter })),
  get: (id: string) => req<ProductionRunDTO>(`/production-runs/${id}`),
  create: (data: ProductionRunCreateInput) =>
    req<ProductionRunDTO>("/production-runs", {
      method: "POST",
      body: JSON.stringify(data),
    }),
  remove: (id: string) => req<void>(`/production-runs/${id}`, { method: "DELETE" }),
  cutting: (contractId?: string) => req<ContractCuttingDTO>("/cutting" + qs({ contractId })),
};

export const importsApi = {
  preview: (data: ImportPreviewInput) =>
    req<ImportPreviewDTO>("/imports/preview", { method: "POST", body: JSON.stringify(data) }),
  apply: (data: ImportApplyInput) =>
    req<ImportApplyDTO>("/imports/apply", { method: "POST", body: JSON.stringify(data) }),
  history: (contractId: string) =>
    req<ImportBatchDTO[]>(`/imports/history?contractId=${encodeURIComponent(contractId)}`),
};

export const resawApi = {
  list: (contractId?: string) => req<ResawOpDTO[]>("/resaws" + qs({ contractId })),
  create: (data: ResawOpCreateInput) =>
    req<ResawOpDTO>("/resaws", { method: "POST", body: JSON.stringify(data) }),
  remove: (id: string) => req<void>(`/resaws/${id}`, { method: "DELETE" }),
};
