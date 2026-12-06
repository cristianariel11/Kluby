import type { NextFunction, Request, Response } from "express";
import { ensureReservationMaintenance } from "../services/reservationJobs.js";

/** Corre (con throttle) la expiración de holds y no-shows antes de leer mesas o reservas. */
export async function reservationMaintenance(_req: Request, _res: Response, next: NextFunction) {
  await ensureReservationMaintenance();
  next();
}
