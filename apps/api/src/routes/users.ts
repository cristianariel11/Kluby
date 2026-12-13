import { Router } from "express";
import {
  createUserAdmin,
  deleteUserAdmin,
  forgotPassword,
  getMe,
  getUserAdmin,
  listUsers,
  login,
  register,
  resetPassword,
  updateMe,
  updateUserAdmin,
} from "../controllers/usersController.js";
import { requireAuth, requireRole } from "../middlewares/auth.js";
import { loginRateLimit } from "../middlewares/rateLimit.js";

export const usersRouter = Router();

usersRouter.get("/", requireAuth, requireRole("SUPER_ADMIN"), listUsers);
usersRouter.post("/register", register);
usersRouter.post("/login", loginRateLimit, login);
usersRouter.get("/me", requireAuth, getMe);
usersRouter.patch("/me", requireAuth, updateMe);
usersRouter.post("/forgot-password", forgotPassword);
usersRouter.post("/reset-password", resetPassword);

// ABM de usuarios del SUPER_ADMIN. Van al final para que /me no caiga en /:id.
usersRouter.post("/", requireAuth, requireRole("SUPER_ADMIN"), createUserAdmin);
usersRouter.get("/:id", requireAuth, requireRole("SUPER_ADMIN"), getUserAdmin);
usersRouter.patch("/:id", requireAuth, requireRole("SUPER_ADMIN"), updateUserAdmin);
usersRouter.delete("/:id", requireAuth, requireRole("SUPER_ADMIN"), deleteUserAdmin);
