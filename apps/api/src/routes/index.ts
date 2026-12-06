import { Router } from "express";
import { assetsRouter } from "./assets.js";
import { clubsRouter } from "./clubs.js";
import { eventsRouter } from "./events.js";
import { guestsRouter } from "./guests.js";
import { invitesRouter } from "./invites.js";
import { loyaltyRouter } from "./loyalty.js";
import { notificationsRouter } from "./notifications.js";
import { productsRouter } from "./products.js";
import { reservationsRouter } from "./reservations.js";
import { systemRouter } from "./system.js";
import { tablesRouter } from "./tables.js";
import { usersRouter } from "./users.js";

/** Todas las rutas cuelgan de /api. */
export const apiRouter = Router();

apiRouter.use(systemRouter); // /health, /plans, /jobs/*, /webhooks/*
apiRouter.use("/users", usersRouter);
apiRouter.use("/clubs", clubsRouter);
apiRouter.use(tablesRouter); // /events/:id/tables*
apiRouter.use(productsRouter); // /events/:id/products*
apiRouter.use("/events", eventsRouter);
apiRouter.use("/reservations", reservationsRouter);
apiRouter.use("/guests", guestsRouter);
apiRouter.use("/notifications", notificationsRouter);
apiRouter.use("/loyalty", loyaltyRouter);
apiRouter.use("/invites", invitesRouter);
apiRouter.use("/assets", assetsRouter);
