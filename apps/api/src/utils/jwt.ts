import jwt, { type SignOptions } from "jsonwebtoken";
import type { UserRole } from "../generated/prisma/enums.js";
import { HttpError } from "../lib/http.js";

export type JwtPayload = { sub: string; role: UserRole };

function secret(): string {
  const value = process.env.JWT_SECRET;
  if (!value) throw new HttpError(500, "Falta configurar JWT_SECRET en el servidor");
  return value;
}

export function signToken(user: { id: string; role: UserRole }): string {
  const expiresIn = (process.env.JWT_EXPIRES_IN ?? "7d") as SignOptions["expiresIn"];
  return jwt.sign({ role: user.role }, secret(), { subject: user.id, expiresIn });
}

export function verifyToken(token: string): JwtPayload {
  const decoded = jwt.verify(token, secret());
  if (typeof decoded === "string" || !decoded.sub) throw new HttpError(401, "La sesión no es válida");
  return { sub: decoded.sub, role: decoded.role as UserRole };
}
