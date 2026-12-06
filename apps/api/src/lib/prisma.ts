import { PrismaPg } from "@prisma/adapter-pg";
import type { PoolConfig } from "pg";
import { Prisma, PrismaClient } from "../generated/prisma/client.js";

// Los montos se guardan como Decimal; en JSON viajan como número (todos están muy por debajo de 2^53).
(Prisma.Decimal.prototype as unknown as { toJSON: () => number }).toJSON = function (this: Prisma.Decimal) {
  return this.toNumber();
};

/**
 * Arma la configuración de `pg` a partir de la URL.
 * - Quita parámetros que solo entiende Prisma (`pgbouncer`, `connection_limit`, ...).
 * - Supabase exige TLS y firma con su propia CA: se usa TLS sin verificar la cadena,
 *   salvo que DATABASE_SSL_STRICT=true (por ejemplo si se configura la CA del proyecto).
 */
function buildPoolConfig(rawUrl: string): PoolConfig {
  const url = new URL(rawUrl);
  const sslmode = url.searchParams.get("sslmode");
  for (const param of ["sslmode", "pgbouncer", "connection_limit", "pool_timeout", "schema", "uselibpqcompat"]) {
    url.searchParams.delete(param);
  }
  const wantsSsl = (sslmode !== null && sslmode !== "disable") || url.hostname.includes("supabase");
  return {
    connectionString: url.toString(),
    max: Number(process.env.DATABASE_POOL_MAX ?? 5),
    ssl: wantsSsl ? { rejectUnauthorized: process.env.DATABASE_SSL_STRICT === "true" } : undefined,
  };
}

function createClient() {
  const url = process.env.DATABASE_URL ?? process.env.POSTGRES_PRISMA_URL;
  if (!url) throw new Error("Falta DATABASE_URL (conexión a PostgreSQL)");
  return new PrismaClient({ adapter: new PrismaPg(buildPoolConfig(url)) });
}

// En desarrollo `tsx watch` recarga módulos: se reutiliza el cliente para no abrir pools de más.
const globalForPrisma = globalThis as unknown as { __klubyPrisma?: ReturnType<typeof createClient> };

export const prisma = globalForPrisma.__klubyPrisma ?? createClient();
if (process.env.NODE_ENV !== "production") globalForPrisma.__klubyPrisma = prisma;

export type Tx = Prisma.TransactionClient;
export { Prisma };
