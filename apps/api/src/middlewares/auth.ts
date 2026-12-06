import type { NextFunction, Request, Response } from "express";
import type { Club } from "../generated/prisma/client.js";
import type { ClubPersonnelInviteRole, UserRole } from "../generated/prisma/enums.js";
import { forbidden, HttpError, notFound, paramId } from "../lib/http.js";
import { prisma } from "../lib/prisma.js";
import { verifyToken } from "../utils/jwt.js";

type AuthUser = NonNullable<Request["user"]>;

async function loadUserFromHeader(req: Request): Promise<AuthUser | null> {
  const header = req.header("authorization");
  if (!header?.startsWith("Bearer ")) return null;
  let payload;
  try {
    payload = verifyToken(header.slice(7).trim());
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(401, "La sesión expiró o no es válida");
  }
  // Se lee el usuario en cada request: así un cambio de rol o una baja impactan al instante.
  const user = await prisma.user.findUnique({
    where: { id: payload.sub },
    select: { id: true, role: true, email: true, fullName: true, isActive: true },
  });
  if (!user || !user.isActive) throw new HttpError(401, "La cuenta no existe o está deshabilitada");
  return { id: user.id, role: user.role, email: user.email, fullName: user.fullName };
}

/** Exige `Authorization: Bearer <token>`. */
export async function requireAuth(req: Request, _res: Response, next: NextFunction) {
  const user = await loadUserFromHeader(req);
  if (!user) throw new HttpError(401, "Tenés que iniciar sesión");
  req.user = user;
  next();
}

/** Si viene token lo valida; si no, sigue como anónimo. */
export async function optionalAuth(req: Request, _res: Response, next: NextFunction) {
  const user = await loadUserFromHeader(req);
  if (user) req.user = user;
  next();
}

/** Restringe por rol global. SUPER_ADMIN siempre pasa. */
export function requireRole(...roles: UserRole[]) {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.user) throw new HttpError(401, "Tenés que iniciar sesión");
    if (req.user.role !== "SUPER_ADMIN" && !roles.includes(req.user.role)) throw forbidden();
    next();
  };
}

export const authUser = (req: Request): AuthUser => {
  if (!req.user) throw new HttpError(401, "Tenés que iniciar sesión");
  return req.user;
};

export type ClubAccess = {
  club: Club;
  isSuperAdmin: boolean;
  isOwner: boolean;
  memberRole: ClubPersonnelInviteRole | null;
};

/** Relación del usuario con el boliche (dueño, personal activo o super admin). */
export async function getClubAccess(user: AuthUser, clubId: string): Promise<ClubAccess> {
  const club = await prisma.club.findUnique({ where: { id: clubId } });
  if (!club) throw notFound("Boliche no encontrado");
  const isSuperAdmin = user.role === "SUPER_ADMIN";
  const isOwner = club.ownerId === user.id;
  let memberRole: ClubPersonnelInviteRole | null = null;
  if (!isOwner && !isSuperAdmin) {
    const member = await prisma.clubMember.findUnique({
      where: { clubId_userId: { clubId, userId: user.id } },
    });
    if (member?.isActive) memberRole = member.role;
  }
  return { club, isSuperAdmin, isOwner, memberRole };
}

/** Dueño del boliche o SUPER_ADMIN. */
export async function assertClubManager(user: AuthUser, clubId: string): Promise<ClubAccess> {
  const access = await getClubAccess(user, clubId);
  if (!access.isOwner && !access.isSuperAdmin) throw forbidden("Solo el dueño del boliche puede hacer esto");
  return access;
}

/**
 * Dueño, SUPER_ADMIN o personal activo del boliche con alguno de los roles indicados.
 * Por defecto acepta STAFF y PUERTA.
 */
export async function assertClubStaff(
  user: AuthUser,
  clubId: string,
  roles: ClubPersonnelInviteRole[] = ["STAFF", "PUERTA"],
): Promise<ClubAccess> {
  const access = await getClubAccess(user, clubId);
  if (access.isOwner || access.isSuperAdmin) return access;
  if (access.memberRole && roles.includes(access.memberRole)) return access;
  throw forbidden("No sos parte del personal autorizado de este boliche");
}

/**
 * Gate del Plan Premium para /api/clubs/:id/reports/*.
 * Requiere ser dueño (o SUPER_ADMIN) y que el boliche tenga plan PREMIUM.
 * SUPER_ADMIN puede ver reportes de cualquier plan.
 */
export async function assertClubHasStatsAccess(req: Request, res: Response, next: NextFunction) {
  const user = authUser(req);
  const clubId = paramId(req);
  const access = await assertClubManager(user, clubId);
  if (access.club.plan !== "PREMIUM" && !access.isSuperAdmin) {
    res.status(403).json({
      message: "Las estadísticas avanzadas son parte del Plan Premium",
      code: "PREMIUM_REQUIRED",
      upgradeUrl: `/api/clubs/${clubId}/upgrade-plan`,
    });
    return;
  }
  res.locals.club = access.club;
  next();
}
