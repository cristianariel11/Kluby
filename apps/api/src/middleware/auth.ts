/// <reference path="../types/express.d.ts" />
import { Role } from "@prisma/client";
import { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";
import { HttpError } from "../lib/http";

type TokenPayload = {
  sub: string;
  role: Role;
};

function secret() {
  const value = process.env.JWT_SECRET;
  if (!value) throw new HttpError(500, "Falta JWT_SECRET");
  return value;
}

export function signToken(user: { id: string; role: Role }) {
  return jwt.sign({ sub: user.id, role: user.role }, secret(), { expiresIn: "7d" });
}

export function requireAuth(req: Request, _res: Response, next: NextFunction) {
  const header = req.header("authorization");
  if (!header?.startsWith("Bearer ")) {
    next(new HttpError(401, "Tenés que iniciar sesión"));
    return;
  }
  try {
    const payload = jwt.verify(header.slice(7), secret()) as TokenPayload;
    req.auth = { id: payload.sub, role: payload.role };
    next();
  } catch {
    next(new HttpError(401, "La sesión no es válida"));
  }
}

export function requireRole(...roles: Role[]) {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.auth) {
      next(new HttpError(401, "Tenés que iniciar sesión"));
      return;
    }
    if (!roles.includes(req.auth.role)) {
      next(new HttpError(403, "No tenés permiso para esta acción"));
      return;
    }
    next();
  };
}
