import type { User } from "../generated/prisma/client.js";

/**
 * Datos de usuario que puede ver el personal del boliche (B2B / staff / puerta).
 * Nunca incluye `dni` ni `birthDate`: usar SIEMPRE este select en consultas B2B.
 */
export const staffUserSelect = {
  id: true,
  fullName: true,
  phone: true,
  profileImageUrl: true,
} as const;

/** Datos mínimos visibles entre clientes (anfitrión ↔ invitados de Mesa Abierta). */
export const peerUserSelect = {
  id: true,
  fullName: true,
  profileImageUrl: true,
} as const;

/** Perfil propio: lo único que devuelve `dni` es /api/users/me al propio usuario. */
export function selfUser(user: User) {
  return {
    id: user.id,
    email: user.email,
    fullName: user.fullName,
    phone: user.phone,
    dni: user.dni,
    birthDate: user.birthDate,
    profileImageUrl: user.profileImageUrl,
    role: user.role,
    signupClubPlan: user.signupClubPlan,
    isVerified: user.isVerified,
    isActive: user.isActive,
    createdAt: user.createdAt,
  };
}

/** URL pública de un asset guardado en la base. */
export const assetUrl = (id: string) => `/api/assets/${id}`;
