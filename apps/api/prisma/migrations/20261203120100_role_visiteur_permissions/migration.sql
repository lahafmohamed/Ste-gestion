-- Matrice du rôle « Visiteur ». Source : DEFAULT_ROLE_PERMISSIONS (packages/shared).
-- « Voir » sur contrat, réception, étalage, débitage, stock, empotage et
-- camions, plus la liste des dépenses sans montants (depenses.view). Ni
-- Finances, ni Comptabilité, ni Ventes, ni Rapport, ni export, ni écriture.
INSERT INTO "role_permission" ("role", "permission") VALUES
('VISITEUR', 'contracts.view'),
('VISITEUR', 'reception.view'),
('VISITEUR', 'etalage.view'),
('VISITEUR', 'debitage.view'),
('VISITEUR', 'stock.view'),
('VISITEUR', 'empotage.view'),
('VISITEUR', 'camions.view'),
('VISITEUR', 'depenses.view')
ON CONFLICT DO NOTHING;
