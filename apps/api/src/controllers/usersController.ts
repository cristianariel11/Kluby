import type { Request, Response } from "express";
import { z } from "zod";
import { badRequest, conflict, HttpError, notFound, paramId, parse } from "../lib/http.js";
import { prisma } from "../lib/prisma.js";
import { selfUser } from "../lib/serializers.js";
import { authUser } from "../middlewares/auth.js";
import { clearLoginAttempts } from "../middlewares/rateLimit.js";
import { sendPasswordResetEmail, isSmtpConfigured } from "../services/mailService.js";
import { generateToken, hashPassword, sha256, verifyPassword } from "../utils/crypto.js";
import { signToken } from "../utils/jwt.js";
import {
  adminCreateUserSchema,
  adminUpdateUserSchema,
  forgotPasswordSchema,
  loginSchema,
  registerSchema,
  resetPasswordSchema,
  updateMeSchema,
  userRole,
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
  // Login correcto: se limpia el contador de intentos de esa IP.
  clearLoginAttempts(req);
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
  role: userRole.optional(),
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

// ───────────── ABM de usuarios (SUPER_ADMIN) ─────────────

const adminUserSelect = {
  id: true,
  fullName: true,
  email: true,
  phone: true,
  dni: true,
  role: true,
  isActive: true,
  createdAt: true,
  profileImageUrl: true,
} as const;

async function assertEmailDniFree(email: string | undefined, dni: string | null | undefined, exceptId?: string) {
  if (email) {
    const taken = await prisma.user.findUnique({ where: { email }, select: { id: true } });
    if (taken && taken.id !== exceptId) throw conflict("Ese email ya tiene una cuenta");
  }
  if (dni) {
    const taken = await prisma.user.findUnique({ where: { dni }, select: { id: true } });
    if (taken && taken.id !== exceptId) throw conflict("Ese DNI ya está registrado");
  }
}

/** Detalle de un usuario para editarlo (incluye el DNI, que el listado no muestra). */
export async function getUserAdmin(req: Request, res: Response) {
  const user = await prisma.user.findUnique({ where: { id: paramId(req) }, select: adminUserSelect });
  if (!user) throw notFound("Usuario no encontrado");
  res.json({ user });
}

/** Alta de un usuario con cualquier rol. */
export async function createUserAdmin(req: Request, res: Response) {
  const input = parse(adminCreateUserSchema, req.body);
  await assertEmailDniFree(input.email, input.dni);
  const user = await prisma.user.create({
    data: {
      email: input.email,
      passwordHash: await hashPassword(input.password),
      fullName: input.fullName,
      phone: input.phone,
      dni: input.dni ?? null,
      role: input.role,
      isVerified: true,
    },
    select: adminUserSelect,
  });
  res.status(201).json({ user });
}

/** Edita datos, rol, estado o contraseña de un usuario. */
export async function updateUserAdmin(req: Request, res: Response) {
  const me = authUser(req);
  const id = paramId(req);
  const input = parse(adminUpdateUserSchema, req.body);
  const current = await prisma.user.findUnique({ where: { id }, select: { id: true } });
  if (!current) throw notFound("Usuario no encontrado");
  // Evita que el super admin se quede afuera de su propio panel.
  if (id === me.id) {
    if (input.role && input.role !== "SUPER_ADMIN") throw badRequest("No podés quitarte el rol de super admin");
    if (input.isActive === false) throw badRequest("No podés deshabilitar tu propia cuenta");
  }
  await assertEmailDniFree(input.email, input.dni, id);
  const user = await prisma.user.update({
    where: { id },
    data: {
      email: input.email,
      fullName: input.fullName,
      phone: input.phone,
      dni: input.dni,
      role: input.role,
      isActive: input.isActive,
      passwordHash: input.password ? await hashPassword(input.password) : undefined,
    },
    select: adminUserSelect,
  });
  res.json({ user });
}

/**
 * Borra un usuario. Si tiene historial (boliches, reservas, invitaciones, mensajes), borrarlo rompería
 * datos de otros: responde 409 y conviene deshabilitarlo.
 */
export async function deleteUserAdmin(req: Request, res: Response) {
  const me = authUser(req);
  const id = paramId(req);
  if (id === me.id) throw badRequest("No podés eliminar tu propia cuenta");
  const user = await prisma.user.findUnique({
    where: { id },
    select: {
      id: true,
      _count: {
        select: {
          ownedClubs: true,
          reservations: true,
          guestEntries: true,
          chatMessages: true,
          createdJoinInvites: true,
          createdEventInvites: true,
        },
      },
    },
  });
  if (!user) throw notFound("Usuario no encontrado");
  const c = user._count;
  if (c.ownedClubs || c.reservations || c.guestEntries || c.chatMessages || c.createdJoinInvites || c.createdEventInvites) {
    throw conflict("El usuario tiene boliches, reservas o actividad registrada. Deshabilitalo en lugar de eliminarlo.", {
      code: "HAS_HISTORY",
      counts: c,
    });
  }
  await prisma.user.delete({ where: { id } });
  res.json({ message: "Usuario eliminado" });
}
