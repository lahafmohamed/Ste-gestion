-- CreateTable
CREATE TABLE "expense_bonus" (
    "id" TEXT NOT NULL,
    "contract_id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "note" TEXT,
    "granted_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "expense_bonus_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "expense_bonus_contract_id_key_idx" ON "expense_bonus"("contract_id", "key");

-- AddForeignKey
ALTER TABLE "expense_bonus" ADD CONSTRAINT "expense_bonus_contract_id_fkey" FOREIGN KEY ("contract_id") REFERENCES "contract"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expense_bonus" ADD CONSTRAINT "expense_bonus_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;
