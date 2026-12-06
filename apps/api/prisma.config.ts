// Configuración del CLI de Prisma 7 (migraciones, seed, studio).
// La CLI usa una conexión directa (sin pooler) porque las migraciones necesitan sesión completa.
// En Supabase: DIRECT_URL = puerto 5432; DATABASE_URL = pooler (puerto 6543) para la app.
import "dotenv/config";
import { defineConfig } from "prisma/config";

const url =
  process.env.DIRECT_URL ??
  process.env.POSTGRES_URL_NON_POOLING ??
  process.env.DATABASE_URL ??
  process.env.POSTGRES_PRISMA_URL ??
  // `prisma generate` no se conecta: este valor solo evita que falle sin .env (por ejemplo en CI).
  "postgresql://placeholder:placeholder@localhost:5432/placeholder";

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
    seed: "tsx prisma/seed.ts",
  },
  datasource: { url },
});
