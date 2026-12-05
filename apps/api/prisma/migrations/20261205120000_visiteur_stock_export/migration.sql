-- Le Visiteur exporte le stock (classeurs STOCK et SUIVI : volumes et pièces,
-- aucun prix). Source : DEFAULT_ROLE_PERMISSIONS (packages/shared).
INSERT INTO "role_permission" ("role", "permission") VALUES
('VISITEUR', 'stock.export')
ON CONFLICT DO NOTHING;
