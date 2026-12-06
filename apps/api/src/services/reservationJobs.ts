import { prisma } from "../lib/prisma.js";
import { eventEndsAt } from "../utils/time.js";
import { restoreRedeemedPoints } from "./loyaltyService.js";
import { notifyMany } from "./notificationService.js";

/**
 * Mantenimiento de reservas:
 * 1. Holds vencidos (PENDING_PAYMENT con expiresAt <= ahora) → EXPIRED, devuelve puntos y rechaza pagos pendientes.
 * 2. Reservas CONFIRMED cuyo evento ya terminó sin check-in → NO_SHOW.
 * 3. Invitados aceptados que nunca pagaron, con el evento terminado → CANCELLED.
 *
 * Se ejecuta:
 * - de forma "lazy" antes de las consultas de mesas y reservas (con throttle por instancia),
 * - con setInterval en desarrollo local,
 * - con el cron de Vercel (GET /api/jobs/reservations).
 * Las consultas de disponibilidad además ignoran holds vencidos aunque el job no haya corrido.
 */

export async function expireStaleHolds(now = new Date()): Promise<number> {
  const stale = await prisma.reservation.findMany({
    where: { status: "PENDING_PAYMENT", expiresAt: { lte: now } },
    select: { id: true, userId: true, code: true },
    take: 500,
  });
  if (!stale.length) return 0;

  let expired = 0;
  for (const reservation of stale) {
    const changed = await prisma.$transaction(async (tx) => {
      // updateMany con condición de estado: si un pago la confirmó en paralelo, no se toca.
      const result = await tx.reservation.updateMany({
        where: { id: reservation.id, status: "PENDING_PAYMENT", expiresAt: { lte: now } },
        data: { status: "EXPIRED" },
      });
      if (!result.count) return false;
      await restoreRedeemedPoints(tx, reservation.id, 100);
      await tx.payment.updateMany({
        where: { reservationId: reservation.id, status: "PENDING", type: { in: ["DEPOSIT", "FULL"] } },
        data: { status: "REJECTED" },
      });
      return true;
    });
    if (changed) expired += 1;
  }
  return expired;
}

export async function markNoShows(now = new Date()): Promise<number> {
  // Candidatas: confirmadas de noches que empezaron hace al menos un día de calendario como máximo margen.
  const candidates = await prisma.reservation.findMany({
    where: { status: "CONFIRMED", event: { date: { lt: now } } },
    select: {
      id: true,
      userId: true,
      event: { select: { name: true, date: true, startTime: true, endTime: true } },
    },
    take: 1000,
  });
  const finished = candidates.filter((r) => eventEndsAt(r.event) <= now);
  if (!finished.length) return 0;

  const ids = finished.map((r) => r.id);
  const result = await prisma.reservation.updateMany({
    where: { id: { in: ids }, status: "CONFIRMED" },
    data: { status: "NO_SHOW" },
  });
  await notifyMany(
    finished.map((r) => ({
      userId: r.userId,
      title: "Reserva marcada como ausente",
      message: `No registramos tu ingreso a ${r.event.name}. La seña no es reintegrable.`,
      linkUrl: `/reservas/${r.id}`,
    })),
  );
  return result.count;
}

export async function cancelUnpaidGuests(now = new Date()): Promise<number> {
  const candidates = await prisma.reservationGuest.findMany({
    where: { status: { in: ["REQUESTED", "ACCEPTED_PENDING_PAYMENT"] }, reservation: { event: { date: { lt: now } } } },
    select: { id: true, reservation: { select: { event: { select: { date: true, startTime: true, endTime: true } } } } },
    take: 1000,
  });
  const ids = candidates.filter((g) => eventEndsAt(g.reservation.event) <= now).map((g) => g.id);
  if (!ids.length) return 0;
  const result = await prisma.reservationGuest.updateMany({
    where: { id: { in: ids }, status: { in: ["REQUESTED", "ACCEPTED_PENDING_PAYMENT"] } },
    data: { status: "CANCELLED" },
  });
  return result.count;
}

export async function runReservationMaintenance() {
  const now = new Date();
  const expired = await expireStaleHolds(now);
  const noShows = await markNoShows(now);
  const cancelledGuests = await cancelUnpaidGuests(now);
  return { expired, noShows, cancelledGuests, ranAt: now.toISOString() };
}

// ───────────── Ejecución lazy con throttle ─────────────

const LAZY_INTERVAL_MS = 30_000;
let lastRun = 0;
let running: Promise<unknown> | null = null;

/** Middleware-friendly: corre el mantenimiento como mucho cada 30 s por instancia. */
export async function ensureReservationMaintenance() {
  const now = Date.now();
  if (running) {
    await running;
    return;
  }
  if (now - lastRun < LAZY_INTERVAL_MS) return;
  lastRun = now;
  running = runReservationMaintenance()
    .catch((error) => console.error("Fallo el mantenimiento de reservas", error))
    .finally(() => {
      running = null;
    });
  await running;
}

/** Job periódico para el servidor local (en Vercel se usa el cron + la verificación lazy). */
export function startReservationJobs(intervalMs = 60_000) {
  const timer = setInterval(() => {
    runReservationMaintenance().catch((error) => console.error("Fallo el job de reservas", error));
  }, intervalMs);
  timer.unref();
  return timer;
}
