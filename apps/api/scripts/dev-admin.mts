// Remet le compte admin de dev (ADMIN_EMAIL / ADMIN_PASSWORD du .env) dans la
// base LOCALE. À lancer après scripts\pull-db-from-vps.bat : la restauration
// remplace la table « user » par celle du VPS, l'admin local prend alors le mot
// de passe du VPS et la connexion automatique de dev échoue.
// Refuse toute base qui n'est pas sur localhost.
import "dotenv/config";
import bcrypt from "bcryptjs";
import { PrismaClient } from "@prisma/client";

const url = process.env.DATABASE_URL ?? "";
const host = url.match(/@([^:/?]+)/)?.[1] ?? "";
if (!["localhost", "127.0.0.1", "::1"].includes(host)) {
  console.error(`Base non locale (${host || "DATABASE_URL absent"}) : rien n'est modifié.`);
  process.exit(1);
}

const email = (process.env.ADMIN_EMAIL ?? "admin@local").toLowerCase();
const password = process.env.ADMIN_PASSWORD ?? "admin123";

const prisma = new PrismaClient();
const passwordHash = await bcrypt.hash(password, 10);
const user = await prisma.user.upsert({
  where: { email },
  update: { passwordHash, active: true, role: "ADMIN" },
  create: { name: "Administrateur", email, passwordHash, role: "ADMIN" },
});
console.log(`Admin de dev prêt : ${user.email} (mot de passe = ADMIN_PASSWORD du .env)`);
await prisma.$disconnect();
