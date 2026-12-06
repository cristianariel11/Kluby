import { Router } from "express";
import {
  createEvent,
  createFloor,
  deleteEvent,
  deleteFloor,
  eventReservations,
  getEvent,
  listEvents,
  listFloors,
  updateEvent,
  updateFloor,
} from "../controllers/eventsController.js";
import { createPubliInvite, listPubliInvites } from "../controllers/invitesController.js";
import { copyLayout, listLayoutSources } from "../controllers/layoutController.js";
import { optionalAuth, requireAuth } from "../middlewares/auth.js";
import { reservationMaintenance } from "../middlewares/maintenance.js";

export const eventsRouter = Router();

eventsRouter.get("/", listEvents);
eventsRouter.post("/", requireAuth, createEvent);
eventsRouter.get("/:id", optionalAuth, getEvent);
eventsRouter.patch("/:id", requireAuth, updateEvent);
eventsRouter.delete("/:id", requireAuth, reservationMaintenance, deleteEvent);

eventsRouter.get("/:id/floors", listFloors);
eventsRouter.post("/:id/floors", requireAuth, createFloor);
eventsRouter.patch("/:id/floors/:floorId", requireAuth, updateFloor);
eventsRouter.delete("/:id/floors/:floorId", requireAuth, deleteFloor);
eventsRouter.get("/:id/layout/sources", requireAuth, listLayoutSources);
eventsRouter.post("/:id/layout/copy", requireAuth, copyLayout);

eventsRouter.get("/:id/reservations", requireAuth, reservationMaintenance, eventReservations);

// Invitaciones de RRPP (Publi) del evento. Equivalen a /api/invites/publi-invites?eventId=.
eventsRouter.get("/:id/publi-invites", requireAuth, listPubliInvites);
eventsRouter.post("/:id/publi-invites", requireAuth, createPubliInvite);
