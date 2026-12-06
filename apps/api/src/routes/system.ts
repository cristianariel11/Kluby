import { Router } from "express";
import { health, mercadoPagoWebhook, plans, reservationsJob } from "../controllers/systemController.js";

export const systemRouter = Router();

systemRouter.get("/health", health);
systemRouter.get("/plans", plans);
systemRouter.get("/jobs/reservations", reservationsJob);
systemRouter.post("/webhooks/mercadopago", mercadoPagoWebhook);
