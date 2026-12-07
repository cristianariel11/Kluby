import { Router } from "express";
import { health, mercadoPagoWebhook, plans, reservationsJob, syncMercadoPagoPayment } from "../controllers/systemController.js";
import { requireAuth } from "../middlewares/auth.js";

export const systemRouter = Router();

systemRouter.get("/health", health);
systemRouter.get("/plans", plans);
systemRouter.get("/jobs/reservations", reservationsJob);
systemRouter.post("/webhooks/mercadopago", mercadoPagoWebhook);
systemRouter.post("/payments/mercadopago/sync", requireAuth, syncMercadoPagoPayment);
