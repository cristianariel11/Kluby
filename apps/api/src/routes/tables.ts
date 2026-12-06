import { Router } from "express";
import { bulkSaveTables, listEventTables } from "../controllers/tablesController.js";
import { optionalAuth, requireAuth } from "../middlewares/auth.js";
import { reservationMaintenance } from "../middlewares/maintenance.js";

/** Mapa de mesas por evento. Se monta en /api. */
export const tablesRouter = Router();

tablesRouter.get("/events/:id/tables", optionalAuth, reservationMaintenance, listEventTables);
tablesRouter.post("/events/:id/tables/bulk", requireAuth, bulkSaveTables);
