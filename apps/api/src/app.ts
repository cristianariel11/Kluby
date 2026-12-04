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
  app.use(
    cors({
      origin: process.env.WEB_ORIGIN ?? "http://localhost:3000",
    }),
  );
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
