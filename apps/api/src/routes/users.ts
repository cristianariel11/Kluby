import { Router } from "express";
import { forgotPassword, getMe, listUsers, login, register, resetPassword, updateMe } from "../controllers/usersController.js";
import { requireAuth, requireRole } from "../middlewares/auth.js";

export const usersRouter = Router();

usersRouter.get("/", requireAuth, requireRole("SUPER_ADMIN"), listUsers);
usersRouter.post("/register", register);
usersRouter.post("/login", login);
usersRouter.get("/me", requireAuth, getMe);
usersRouter.patch("/me", requireAuth, updateMe);
usersRouter.post("/forgot-password", forgotPassword);
usersRouter.post("/reset-password", resetPassword);
