-- Rôle « Saisie » : une personne tient tous les postes, sans jamais voir
-- l'argent. Valeur seule ici : PostgreSQL refuse d'utiliser une valeur d'enum
-- dans la transaction qui l'ajoute — les permissions suivent dans la
-- migration d'après.
ALTER TYPE "UserRole" ADD VALUE 'SAISIE';
