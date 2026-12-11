-- Finger joint : la ligne passe de l'épaisseur au format (catalogue
-- FJ_PRODUCTS, packages/shared). Les panneaux de 4,5 et 2,5 cm du classeur de
-- novembre deviennent les formats PANNEAU_45 et PANNEAU_25 (1,22 × 2,44 m) ;
-- le panneau de 4 cm et les portes 93/83/73/63 n'ont pas encore de saisie.

-- Garde-fou, avant toute modification : seules les épaisseurs 45 et 25 mm
-- ont pu être saisies (validation partagée). Autre chose = arrêt, rien touché.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "finger_joint_line" WHERE "thickness_mm" NOT IN (45, 25)) THEN
    RAISE EXCEPTION 'finger_joint_line : épaisseur autre que 45 ou 25 mm, migration arrêtée';
  END IF;
END $$;

-- AlterTable
ALTER TABLE "finger_joint_line" ADD COLUMN "product" TEXT;

UPDATE "finger_joint_line"
SET "product" = CASE "thickness_mm" WHEN 45 THEN 'PANNEAU_45' WHEN 25 THEN 'PANNEAU_25' END;

ALTER TABLE "finger_joint_line" ALTER COLUMN "product" SET NOT NULL;

-- DropIndex
DROP INDEX "finger_joint_line_movement_id_thickness_mm_key";

-- AlterTable
ALTER TABLE "finger_joint_line" DROP COLUMN "thickness_mm";

-- CreateIndex
CREATE UNIQUE INDEX "finger_joint_line_movement_id_product_key" ON "finger_joint_line"("movement_id", "product");
