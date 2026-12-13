import cors, { type CorsOptions } from "cors";
import express from "express";
import { errorHandler, notFoundHandler } from "./lib/http.js";
import { apiRouter } from "./routes/index.js";

/**
 * Orígenes permitidos (CORS):
 * - WEB_ORIGIN / PUBLIC_APP_URL (varios separados por coma; "*" como comodín de subdominio para previews),
 * - el WebView de Capacitor en Android/iOS (capacitor://localhost, http(s)://localhost).
 */
function corsOrigins(): CorsOptions["origin"] {
  const configured = [process.env.WEB_ORIGIN, process.env.PUBLIC_APP_URL]
    .filter(Boolean)
    .join(",")
    .split(",")
    .map((o) => o.trim().replace(/\/+$/, ""))
    .filter(Boolean);
  const defaults = ["http://localhost:3000", "capacitor://localhost", "ionic://localhost", "http://localhost", "https://localhost"];
  return [...new Set([...configured, ...defaults])].map((origin) =>
    origin.includes("*")
      ? new RegExp(`^${origin.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, "[a-z0-9-]+")}$`)
      : origin,
  );
}

/**
 * Cabeceras de seguridad en todas las respuestas.
 * - X-Frame-Options / frame-ancestors: evitan que el sitio se cargue en un iframe (clickjacking).
 * - X-Content-Type-Options: evita que el navegador "adivine" el tipo de contenido (MIME sniffing).
 * - Referrer-Policy: limita qué URL se filtra al navegar a otros sitios.
 */
function securityHeaders(_req: express.Request, res: express.Response, next: express.NextFunction) {
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("Content-Security-Policy", "frame-ancestors 'none'");
  next();
}

export function createApp() {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", true);

  app.use(securityHeaders);
  app.use(cors({ origin: corsOrigins(), credentials: false, maxAge: 86_400 }));
  // Vercel corta en 4,5 MB; las imágenes en base64 entran con este límite.
  app.use(express.json({ limit: "4.5mb" }));
  app.use(express.urlencoded({ extended: false, limit: "100kb" }));

  app.use("/api", apiRouter);
  app.use("/api", notFoundHandler);

  app.use(errorHandler);
  return app;
}
