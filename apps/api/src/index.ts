import "dotenv/config";
import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createApp } from "./app.js";
import { startReservationJobs } from "./services/reservationJobs.js";

/**
 * Entrada única de la API.
 * - En Vercel se exporta la app Express como handler serverless (ver api/index.mjs y vercel.json en la raíz del repo).
 * - En local (`npm run dev`) además levanta el servidor en PORT, sirve public/ y arranca el job de reservas.
 */
const app = createApp();

const isServerless = Boolean(process.env.VERCEL);
const isEntryPoint = process.argv[1] ? path.resolve(process.argv[1]) === fileURLToPath(import.meta.url) : false;

if (!isServerless && (isEntryPoint || process.env.KLUBY_LISTEN === "true")) {
  const publicDir = path.resolve(process.cwd(), "public");
  app.use(express.static(publicDir));
  const port = Number(process.env.PORT ?? 4000);
  app.listen(port, () => {
    console.log(`Kluby API escuchando en http://localhost:${port}`);
  });
  startReservationJobs();
}

export default app;
export { app };
