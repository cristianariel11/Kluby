import type { Request, Response } from "express";
import { z } from "zod";
import { badRequest, conflict, HttpError, parse } from "../lib/http.js";
import { prisma } from "../lib/prisma.js";
import { selfUser } from "../lib/serializers.js";
import { authUser } from "../middlewares/auth.js";
import { sendPasswordResetEmail, isSmtpConfigured } from "../services/mailService.js";
import { generateToken, hashPassword, sha256, verifyPassword } from "../utils/crypto.js";
import { signToken } from "../utils/jwt.js";
import {
  forgotPasswordSchema,
  loginSchema,
  registerSchema,
  resetPasswordSchema,
  updateMeSchema,
} from "../utils/validators.js";

const RESET_TOKEN_TTL_MINUTES = 30;

export async function register(req: Request, res: Response) {
  const input = parse(registerSchema, req.body);
  if (await prisma.user.findUnique({ where: { email: input.email } })) {
    throw conflict("Ese email ya tiene una cuenta");
  }
  if (input.dni && (await prisma.user.findUnique({ where: { dni: input.dni } }))) {
    throw conflict("Ese DNI ya está registrado");
  }
  const user = await prisma.user.create({
    data: {
      email: input.email,
      passwordHash: await hashPassword(input.password),
      fullName: input.fullName,
      phone: input.phone,
      dni: input.dni ?? null,
      birthDate: input.birthDate ?? null,
      role: input.accountType,
      signupClubPlan: input.accountType === "CLUB_ADMIN" ? (input.signupClubPlan ?? "BASIC") : null,
    },
  });
  res.status(201).json({ token: signToken(user), user: selfUser(user) });
}

export async function login(req: Request, res: Response) {
  const input = parse(loginSchema, req.body);
  const user = await prisma.user.findUnique({ where: { email: input.email } });
  // Mismo mensaje para email inexistente y clave incorrecta (no revela qué cuentas existen).
  if (!user || !(await verifyPassword(input.password, user.passwordHash))) {
    throw new HttpError(401, "Email o contraseña incorrectos");
  }
  if (!user.isActive) throw new HttpError(403, "La cuenta está deshabilitada");
  res.json({ token: signToken(user), user: selfUser(user) });
}

export async function getMe(req: Request, res: Response) {
  const { id } = authUser(req);
  const user = await prisma.user.findUniqueOrThrow({ where: { id } });
  const [ownedClubs, memberships] = await Promise.all([
    prisma.club.findMany({
      where: { ownerId: id },
      select: { id: true, name: true, plan: true, logoUrl: true, isActive: true },
      orderBy: { createdAt: "asc" },
    }),
    prisma.clubMember.findMany({
      where: { userId: id, isActive: true },
      select: { role: true, club: { select: { id: true, name: true, plan: true, logoUrl: true } } },
    }),
  ]);
  res.json({
    user: selfUser(user),
    ownedClubs,
    memberships: memberships.map((m) => ({ role: m.role, ...m.club })),
  });
}

export async function updateMe(req: Request, res: Response) {
  const { id } = authUser(req);
  const input = parse(updateMeSchema, req.body);
  const user = await prisma.user.findUniqueOrThrow({ where: { id } });

  if (input.dni && input.dni !== user.dni) {
    const taken = await prisma.user.findUnique({ where: { dni: input.dni } });
    if (taken) throw conflict("Ese DNI ya está registrado");
  }
  let passwordHash: string | undefined;
  if (input.newPassword) {
    if (!(await verifyPassword(input.currentPassword ?? "", user.passwordHash))) {
      throw badRequest("La contraseña actual no es correcta");
    }
    passwordHash = await hashPassword(input.newPassword);
  }
  const updated = await prisma.user.update({
    where: { id },
    data: {
      fullName: input.fullName,
      phone: input.phone,
      dni: input.dni,
      birthDate: input.birthDate,
      profileImageUrl: input.profileImageUrl,
      passwordHash,
    },
  });
  res.json({ user: selfUser(updated) });
}

export async function forgotPassword(req: Request, res: Response) {
  const { email } = parse(forgotPasswordSchema, req.body);
  const user = await prisma.user.findUnique({ where: { email } });
  const genericMessage = "Si el email está registrado, te enviamos las instrucciones para recuperar la contraseña.";
  if (!user || !user.isActive) {
    res.json({ message: genericMessage });
    return;
  }

  const token = generateToken();
  const expiresAt = new Date(Date.now() + RESET_TOKEN_TTL_MINUTES * 60_000);
  await prisma.$transaction([
    // Un solo token vigente por usuario.
    prisma.passwordResetToken.updateMany({
      where: { userId: user.id, usedAt: null },
      data: { usedAt: new Date() },
    }),
    prisma.passwordResetToken.create({ data: { userId: user.id, tokenHash: sha256(token), expiresAt } }),
  ]);

  if (isSmtpConfigured()) {
    await sendPasswordResetEmail(user.email, user.fullName, token);
    res.json({ message: genericMessage });
    return;
  }
  // Sin SMTP, el token solo vuelve en la respuesta fuera de producción (o con ALLOW_DEMO_RESET=true).
  // En producción devolverlo permitiría a cualquiera cambiar la contraseña de otro conociendo su email.
  if (!canExposeResetToken()) {
    console.warn("[forgot-password] SMTP no configurado: no se pudo enviar el email de recupero (el token no se expone en producción).");
    res.json({ message: genericMessage });
    return;
  }
  res.json({ message: genericMessage, resetToken: token, expiresAt, delivery: "response" });
}

/** El token de recupero puede viajar en la respuesta solo en desarrollo/demo. */
export function canExposeResetToken() {
  return process.env.NODE_ENV !== "production" || process.env.ALLOW_DEMO_RESET === "true";
}

export async function resetPassword(req: Request, res: Response) {
  const input = parse(resetPasswordSchema, req.body);
  const record = await prisma.passwordResetToken.findUnique({ where: { tokenHash: sha256(input.token) } });
  if (!record || record.usedAt || record.expiresAt <= new Date()) {
    throw badRequest("El enlace para recuperar la contraseña es inválido o venció");
  }
  const passwordHash = await hashPassword(input.password);
  const [, user] = await prisma.$transaction([
    prisma.passwordResetToken.update({ where: { id: record.id }, data: { usedAt: new Date() } }),
    prisma.user.update({ where: { id: record.userId }, data: { passwordHash } }),
  ]);
  res.json({ message: "Contraseña actualizada", token: signToken(user), user: selfUser(user) });
}

const userListQuery = z.object({
  q: z.string().trim().max(80).optional(),
  role: z.enum(["CLIENT", "CLUB_ADMIN", "STAFF", "PUERTA", "SUPER_ADMIN"]).optional(),
  take: z.coerce.number().int().min(1).max(500).default(200),
});

/** Listado global de usuarios para el SUPER_ADMIN. Nunca incluye dni, fecha de nacimiento ni hashes. */
export async function listUsers(req: Request, res: Response) {
  const query = parse(userListQuery, req.query);
  const where = {
    role: query.role,
    ...(query.q
      ? { OR: [{ fullName: { contains: query.q, mode: "insensitive" as const } }, { email: { contains: query.q, mode: "insensitive" as const } }] }
      : {}),
  };
  const [users, total, byRole] = await Promise.all([
    prisma.user.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take: query.take,
      select: {
        id: true,
        fullName: true,
        email: true,
        phone: true,
        role: true,
        isActive: true,
        createdAt: true,
        profileImageUrl: true,
        _count: { select: { ownedClubs: true, reservations: true, memberships: true } },
      },
    }),
    prisma.user.count({ where }),
    prisma.user.groupBy({ by: ["role"], _count: { _all: true } }),
  ]);
  res.json({
    total,
    byRole: Object.fromEntries(byRole.map((r) => [r.role, r._count._all])),
    users: users.map(({ _count, ...u }) => ({ ...u, ownedClubs: _count.ownedClubs, reservations: _count.reservations, memberships: _count.memberships })),
  });
}
