import { Router } from "express";
import { cancelGuest, payGuestShare, respondToGuest } from "../controllers/guestsController.js";
import { requireAuth } from "../middlewares/auth.js";

export const guestsRouter = Router();

guestsRouter.use(requireAuth);
guestsRouter.patch("/:guestId/respond", respondToGuest);
guestsRouter.post("/:guestId/pay", payGuestShare);
guestsRouter.post("/:guestId/cancel", cancelGuest);
