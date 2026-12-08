-- CreateEnum
CREATE TYPE "FingerJointKind" AS ENUM ('INVENTAIRE', 'PRODUCTION', 'SORTIE');

-- CreateTable
CREATE TABLE "finger_joint_movement" (
    "id" TEXT NOT NULL,
    "kind" "FingerJointKind" NOT NULL,
    "moved_at" TIMESTAMP(3) NOT NULL,
    "reference" TEXT,
    "note" TEXT,
    "source_file" TEXT,
    "user_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "finger_joint_movement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "finger_joint_line" (
    "id" TEXT NOT NULL,
    "movement_id" TEXT NOT NULL,
    "thickness_mm" INTEGER NOT NULL,
    "count" INTEGER NOT NULL,
    "sanded" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "finger_joint_line_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "finger_joint_movement_moved_at_idx" ON "finger_joint_movement"("moved_at");

-- CreateIndex
CREATE INDEX "finger_joint_movement_source_file_idx" ON "finger_joint_movement"("source_file");

-- CreateIndex
CREATE UNIQUE INDEX "finger_joint_line_movement_id_thickness_mm_key" ON "finger_joint_line"("movement_id", "thickness_mm");

-- AddForeignKey
ALTER TABLE "finger_joint_movement" ADD CONSTRAINT "finger_joint_movement_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "finger_joint_line" ADD CONSTRAINT "finger_joint_line_movement_id_fkey" FOREIGN KEY ("movement_id") REFERENCES "finger_joint_movement"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Module Finger joint : saisie (journée, sortie) et inventaire pour les postes
-- de production, lecture + export pour les autres. Source :
-- DEFAULT_ROLE_PERMISSIONS (packages/shared).
INSERT INTO "role_permission" ("role", "permission") VALUES
('BUREAU', 'fingerjoint.view'),
('BUREAU', 'fingerjoint.export'),
('SAISIE', 'fingerjoint.view'),
('SAISIE', 'fingerjoint.create'),
('SAISIE', 'fingerjoint.edit'),
('SAISIE', 'fingerjoint.delete'),
('SAISIE', 'fingerjoint.export'),
('PARC', 'fingerjoint.view'),
('PARC', 'fingerjoint.export'),
('SCIERIE', 'fingerjoint.view'),
('SCIERIE', 'fingerjoint.create'),
('SCIERIE', 'fingerjoint.edit'),
('SCIERIE', 'fingerjoint.delete'),
('SCIERIE', 'fingerjoint.export'),
('EXPORT', 'fingerjoint.view'),
('EXPORT', 'fingerjoint.export'),
('VISITEUR', 'fingerjoint.view'),
('VISITEUR', 'fingerjoint.export')
ON CONFLICT DO NOTHING;
