import cors from "cors";
import express from "express";
import { ZodError } from "zod";
import { HttpError } from "./lib/http";
import { authRouter } from "./routes/auth";
import { ownerRouter } from "./routes/owner";
import { publicRouter } from "./routes/public";
import { reservationsRouter } from "./routes/reservations";

export function createApp() {
  const app = express();
  // WEB_ORIGIN acepta varias URLs separadas por coma.
  // Un origen con "*" (por ejemplo https://kluby-*.vercel.app) cubre los deploys de preview.
  const origins = (process.env.WEB_ORIGIN ?? "http://localhost:3000")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean)
    .map((origin) =>
      origin.includes("*")
        ? new RegExp(`^${origin.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, "[a-z0-9-]+")}$`)
        : origin,
    );
  app.use(cors({ origin: origins }));
  app.use(express.json());

  app.get("/api/health", (_req, res) => {
    res.json({ ok: true });
  });
  app.use("/api/auth", authRouter);
  app.use("/api", publicRouter);
  app.use("/api/owner", ownerRouter);
  app.use("/api/reservations", reservationsRouter);

  app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    if (error instanceof HttpError) {
      res.status(error.status).json({ message: error.message });
      return;
    }
    if (error instanceof ZodError) {
      res.status(400).json({ message: error.issues[0]?.message ?? "Datos inválidos" });
      return;
    }
    console.error(error);
    res.status(500).json({ message: "Error interno" });
  });

  return app;
}
