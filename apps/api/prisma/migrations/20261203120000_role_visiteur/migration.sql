-- Rôle « Visiteur » : regarde tout, ne modifie rien, ne voit aucun prix.
-- Valeur seule ici : PostgreSQL refuse d'utiliser une valeur d'enum dans la
-- transaction qui l'ajoute — les permissions suivent dans la migration
-- d'après.
ALTER TYPE "UserRole" ADD VALUE 'VISITEUR';
