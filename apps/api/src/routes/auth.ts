import { Role } from "@prisma/client";
import bcrypt from "bcryptjs";
import { Router } from "express";
import { z } from "zod";
import { asyncHandler, HttpError, parseBody } from "../lib/http";
import { prisma } from "../lib/prisma";
import { publicUser } from "../lib/present";
import { requireAuth, signToken } from "../middleware/auth";

const registerSchema = z.object({
  email: z.string().email("El email no es válido"),
  password: z.string().min(6, "La contraseña necesita al menos 6 caracteres"),
  name: z.string().trim().min(2, "El nombre es muy corto"),
  phone: z.string().trim().optional(),
  role: z.enum(["CLIENT", "OWNER"]),
});

const loginSchema = z.object({
  email: z.string().email("El email no es válido"),
  password: z.string().min(1, "Ingresá la contraseña"),
});

export const authRouter = Router();

authRouter.post(
  "/register",
  asyncHandler(async (req, res) => {
    const input = parseBody(registerSchema, req.body);
    const email = input.email.toLowerCase();
    const existing = await prisma.user.findUnique({ where: { email } });
    if (existing) throw new HttpError(409, "Ese email ya tiene una cuenta");

    const user = await prisma.user.create({
      data: {
        email,
        passwordHash: await bcrypt.hash(input.password, 10),
        name: input.name,
        phone: input.phone || null,
        role: input.role as Role,
      },
    });

    res.status(201).json({ token: signToken(user), user: publicUser(user) });
  }),
);

authRouter.post(
  "/login",
  asyncHandler(async (req, res) => {
    const input = parseBody(loginSchema, req.body);
    const user = await prisma.user.findUnique({
      where: { email: input.email.toLowerCase() },
    });
    if (!user || !(await bcrypt.compare(input.password, user.passwordHash))) {
      throw new HttpError(401, "Email o contraseña incorrectos");
    }
    res.json({ token: signToken(user), user: publicUser(user) });
  }),
);

authRouter.get(
  "/me",
  requireAuth,
  asyncHandler(async (req, res) => {
    const user = await prisma.user.findUnique({ where: { id: req.auth!.id } });
    if (!user) throw new HttpError(401, "La sesión no es válida");
    res.json({ user: publicUser(user) });
  }),
);
