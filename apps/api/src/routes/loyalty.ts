import { Router } from "express";
import { balances } from "../controllers/loyaltyController.js";
import { requireAuth } from "../middlewares/auth.js";

export const loyaltyRouter = Router();

loyaltyRouter.get("/balances", requireAuth, balances);
