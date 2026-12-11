-- Le Visiteur exporte aussi les classeurs du contrat, du camion (étalage), du
-- débitage et du conteneur (empotage). Aucun prix dans ces trois derniers ;
-- l'export contrat ne sort les FCFA qu'avec `finances.view` et la feuille
-- Comptes qu'avec `compta.view`, que le Visiteur n'a pas.
-- Source : DEFAULT_ROLE_PERMISSIONS (packages/shared).
INSERT INTO "role_permission" ("role", "permission") VALUES
('VISITEUR', 'contracts.export')
ON CONFLICT DO NOTHING;
