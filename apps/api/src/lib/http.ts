import type { NextFunction, Request, Response } from "express";
import { z, ZodError } from "zod";
import { Prisma } from "../generated/prisma/client.js";

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
    public details?: unknown,
  ) {
    super(message);
  }
}

export const badRequest = (message: string, details?: unknown) => new HttpError(400, message, details);
export const forbidden = (message = "No tenés permiso para esta acción") => new HttpError(403, message);
export const notFound = (message = "No encontrado") => new HttpError(404, message);
export const conflict = (message: string, details?: unknown) => new HttpError(409, message, details);

/** Valida con zod y devuelve el dato tipado; el error lo traduce el handler global a 400. */
export function parse<T extends z.ZodType>(schema: T, data: unknown): z.infer<T> {
  return schema.parse(data);
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Lee un parámetro de ruta que debe ser UUID (400 si no lo es). */
export function paramId(req: Request, name = "id"): string {
  const value = String(req.params[name] ?? "");
  if (!UUID_RE.test(value)) throw badRequest(`El parámetro "${name}" no es un identificador válido`);
  return value;
}

export function notFoundHandler(req: Request, res: Response) {
  res.status(404).json({ message: `Ruta no encontrada: ${req.method} ${req.path}` });
}

export function errorHandler(error: unknown, _req: Request, res: Response, _next: NextFunction) {
  if (error instanceof HttpError) {
    res.status(error.status).json({ message: error.message, details: error.details });
    return;
  }
  if (error instanceof ZodError) {
    res.status(400).json({
      message: error.issues[0]?.message ?? "Datos inválidos",
      issues: error.issues.map((issue) => ({ path: issue.path.join("."), message: issue.message })),
    });
    return;
  }
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === "P2002") {
      res.status(409).json({ message: "Ya existe un registro con esos datos", target: error.meta?.target });
      return;
    }
    if (error.code === "P2025") {
      res.status(404).json({ message: "No encontrado" });
      return;
    }
    if (error.code === "P2023") {
      res.status(400).json({ message: "Identificador inválido" });
      return;
    }
    if (error.code === "P2003") {
      res.status(409).json({ message: "El registro está referenciado por otros datos" });
      return;
    }
  }
  if ((error as { name?: string })?.name === "MulterError") {
    const code = (error as { code?: string }).code;
    res.status(400).json({ message: code === "LIMIT_FILE_SIZE" ? "La imagen supera los 3 MB" : "Archivo inválido" });
    return;
  }
  const status = (error as { status?: number; type?: string })?.status;
  if (status === 413) {
    res.status(413).json({ message: "El cuerpo de la petición es demasiado grande" });
    return;
  }
  if (status === 400 && (error as { type?: string }).type === "entity.parse.failed") {
    res.status(400).json({ message: "JSON inválido" });
    return;
  }
  console.error(error);
  res.status(500).json({ message: "Error interno del servidor" });
}
