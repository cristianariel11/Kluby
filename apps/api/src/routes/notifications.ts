import { Router } from "express";
import { listNotifications, markAllNotificationsRead, markNotificationRead } from "../controllers/notificationsController.js";
import { requireAuth } from "../middlewares/auth.js";

export const notificationsRouter = Router();

notificationsRouter.use(requireAuth);
notificationsRouter.get("/", listNotifications);
notificationsRouter.patch("/read-all", markAllNotificationsRead);
notificationsRouter.patch("/:id/read", markNotificationRead);
