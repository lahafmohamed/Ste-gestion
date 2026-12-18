-- CreateEnum
CREATE TYPE "CashMovementKind" AS ENUM ('IN', 'OUT');

-- CreateTable
CREATE TABLE "menuiserie_cash_movement" (
    "id" TEXT NOT NULL,
    "kind" "CashMovementKind" NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "label" TEXT NOT NULL,
    "note" TEXT,
    "moved_at" TIMESTAMP(3) NOT NULL,
    "method" "PaymentMethod",
    "created_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "menuiserie_cash_movement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "office_expense" (
    "id" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "category" TEXT,
    "amount" DECIMAL(18,2) NOT NULL,
    "note" TEXT,
    "expense_date" TIMESTAMP(3) NOT NULL,
    "method" "PaymentMethod" NOT NULL,
    "reference" TEXT,
    "created_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "office_expense_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "menuiserie_cash_movement_moved_at_idx" ON "menuiserie_cash_movement"("moved_at");

-- CreateIndex
CREATE INDEX "office_expense_expense_date_idx" ON "office_expense"("expense_date");

-- AddForeignKey
ALTER TABLE "menuiserie_cash_movement" ADD CONSTRAINT "menuiserie_cash_movement_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "office_expense" ADD CONSTRAINT "office_expense_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Module Caisse menuiserie : le bureau la suit et l'approvisionne. Aucun autre
-- rôle ne l'a par défaut ; le compte du menuisier la reçoit à la main (écran
-- Utilisateurs). Source : DEFAULT_ROLE_PERMISSIONS (packages/shared).
INSERT INTO "role_permission" ("role", "permission") VALUES
('BUREAU', 'caisse.view'),
('BUREAU', 'caisse.edit')
ON CONFLICT DO NOTHING;
