import { Router } from "express";
import { listMessages, postMessage } from "../controllers/chatController.js";
import { applyToOpenTable } from "../controllers/guestsController.js";
import { createOrder, listOrders, payOrder, updateOrderStatus } from "../controllers/ordersController.js";
import {
  cancelQuote,
  cancelReservation,
  checkin,
  completeReservation,
  confirmReservation,
  getReservation,
  holdTable,
  listOpenTables,
  myReservations,
  updateHold,
} from "../controllers/reservationsController.js";
import { optionalAuth, requireAuth } from "../middlewares/auth.js";
import { reservationMaintenance } from "../middlewares/maintenance.js";

export const reservationsRouter = Router();

reservationsRouter.use(reservationMaintenance);

// Rutas fijas antes de /:id.
reservationsRouter.get("/my", requireAuth, myReservations);
reservationsRouter.get("/open", optionalAuth, listOpenTables);
reservationsRouter.post("/hold", requireAuth, holdTable);
reservationsRouter.post("/checkin", requireAuth, checkin);

reservationsRouter.get("/:id", requireAuth, getReservation);
reservationsRouter.patch("/:id/hold", requireAuth, updateHold);
reservationsRouter.post("/:id/confirm", requireAuth, confirmReservation);
reservationsRouter.get("/:id/cancel-quote", requireAuth, cancelQuote);
reservationsRouter.post("/:id/cancel", requireAuth, cancelReservation);
reservationsRouter.post("/:id/complete", requireAuth, completeReservation);

// Mesa Abierta
reservationsRouter.post("/:id/apply", requireAuth, applyToOpenTable);

// Chat de mesa
reservationsRouter.get("/:id/chat", requireAuth, listMessages);
reservationsRouter.post("/:id/chat", requireAuth, postMessage);

// Pedidos de consumo
reservationsRouter.get("/:id/orders", requireAuth, listOrders);
reservationsRouter.post("/:id/orders", requireAuth, createOrder);
reservationsRouter.post("/:id/orders/:orderId/pay", requireAuth, payOrder);
reservationsRouter.patch("/:id/orders/:orderId", requireAuth, updateOrderStatus);
