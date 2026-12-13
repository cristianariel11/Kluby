import type { NextFunction, Request, Response } from "express";
import { HttpError } from "../lib/http.js";

/**
 * Límite de intentos por IP en una ventana de tiempo, guardado en memoria.
 * Pensado para frenar ataques de fuerza bruta contra el login.
 *
 * Nota: la memoria es por instancia. En un entorno serverless (varias instancias)
 * conviene un almacén compartido como Redis; para este proyecto alcanza.
 */
const WINDOW_MS = 15 * 60_000; // 15 minutos
const MAX_ATTEMPTS = 5;

type Attempt = { count: number; firstAt: number };
const attempts = new Map<string, Attempt>();

function clientKey(req: Request): string {
  return req.ip ?? req.socket.remoteAddress ?? "unknown";
}

/** Middleware: bloquea si una IP supera MAX_ATTEMPTS en WINDOW_MS. */
export function loginRateLimit(req: Request, _res: Response, next: NextFunction) {
  const key = clientKey(req);
  const now = Date.now();
  const current = attempts.get(key);

  if (current && now - current.firstAt < WINDOW_MS) {
    if (current.count >= MAX_ATTEMPTS) {
      throw new HttpError(429, "Demasiados intentos. Probá de nuevo en unos minutos.");
    }
    current.count += 1;
  } else {
    attempts.set(key, { count: 1, firstAt: now });
  }
  next();
}

/** Borra el contador de una IP tras un login exitoso. */
export function clearLoginAttempts(req: Request): void {
  attempts.delete(clientKey(req));
}
