import { Router } from "express";
import { z } from "zod";
import { asyncHandler, HttpError, parseBody } from "../lib/http";
import { prisma } from "../lib/prisma";
import { publicReservation } from "../lib/present";
import { requireAuth, requireRole } from "../middleware/auth";

const createSchema = z.object({
  tableId: z.string().min(1, "Elegí una mesa"),
  guests: z.number().int().min(1, "Indicá cuántas personas van"),
});

const reservationInclude = {
  payment: true,
  user: true,
  table: { include: { event: { include: { club: true } } } },
} as const;

export const reservationsRouter = Router();

reservationsRouter.use(requireAuth);

reservationsRouter.get(
  "/validate/:token",
  requireRole("OWNER"),
  asyncHandler(async (req, res) => {
    const reservation = await prisma.reservation.findUnique({
      where: { qrToken: req.params.token },
      include: reservationInclude,
    });
    const ownsClub = reservation?.table.event.club.ownerId === req.auth!.id;
    if (!reservation || !ownsClub || reservation.status === "CANCELLED" || reservation.status === "PENDING_PAYMENT") {
      res.json({ result: "invalid", reservation: null });
      return;
    }
    if (reservation.status === "USED") {
      res.json({ result: "used", reservation: publicReservation(reservation) });
      return;
    }

    const used = await prisma.reservation.update({
      where: { id: reservation.id },
      data: { status: "USED", usedAt: new Date() },
      include: reservationInclude,
    });
    res.json({ result: "valid", reservation: publicReservation(used) });
  }),
);

reservationsRouter.get(
  "/",
  requireRole("CLIENT"),
  asyncHandler(async (req, res) => {
    const reservations = await prisma.reservation.findMany({
      where: { userId: req.auth!.id },
      orderBy: { createdAt: "desc" },
      include: reservationInclude,
    });
    res.json({ reservations: reservations.map(publicReservation) });
  }),
);

reservationsRouter.get(
  "/:id",
  requireRole("CLIENT"),
  asyncHandler(async (req, res) => {
    const reservation = await prisma.reservation.findFirst({
      where: { id: req.params.id, userId: req.auth!.id },
      include: reservationInclude,
    });
    if (!reservation) throw new HttpError(404, "No encontramos esa reserva");
    res.json({ reservation: publicReservation(reservation) });
  }),
);

reservationsRouter.post(
  "/",
  requireRole("CLIENT"),
  asyncHandler(async (req, res) => {
    const input = parseBody(createSchema, req.body);
    const reservation = await prisma.$transaction(async (tx) => {
      const table = await tx.table.findUnique({
        where: { id: input.tableId },
        include: { event: true },
      });
      if (!table || table.event.status !== "PUBLISHED") {
        throw new HttpError(404, "Esa mesa no está disponible");
      }
      if (input.guests > table.capacity) {
        throw new HttpError(400, `La mesa es para hasta ${table.capacity} personas`);
      }
      const held = await tx.table.updateMany({
        where: { id: table.id, status: "AVAILABLE" },
        data: { status: "HELD" },
      });
      if (held.count !== 1) {
        throw new HttpError(409, "Esa mesa acaba de reservarse");
      }
      return tx.reservation.create({
        data: {
          userId: req.auth!.id,
          tableId: table.id,
          guests: input.guests,
          status: "PENDING_PAYMENT",
        },
        include: reservationInclude,
      });
    });
    res.status(201).json({ reservation: publicReservation(reservation) });
  }),
);

reservationsRouter.post(
  "/:id/pay",
  requireRole("CLIENT"),
  asyncHandler(async (req, res) => {
    const reservation = await prisma.$transaction(async (tx) => {
      const current = await tx.reservation.findFirst({
        where: { id: req.params.id, userId: req.auth!.id },
        include: { table: true },
      });
      if (!current) throw new HttpError(404, "No encontramos esa reserva");
      if (current.status !== "PENDING_PAYMENT") {
        throw new HttpError(409, "Esta reserva ya no está pendiente de pago");
      }
      await tx.payment.create({
        data: {
          reservationId: current.id,
          amount: current.table.price,
          status: "APPROVED",
          method: "SIMULATED",
        },
      });
      await tx.table.update({
        where: { id: current.tableId },
        data: { status: "RESERVED" },
      });
      return tx.reservation.update({
        where: { id: current.id },
        data: { status: "CONFIRMED", qrToken: crypto.randomUUID() },
        include: reservationInclude,
      });
    });
    res.json({ reservation: publicReservation(reservation) });
  }),
);

reservationsRouter.post(
  "/:id/cancel",
  requireRole("CLIENT"),
  asyncHandler(async (req, res) => {
    const reservation = await prisma.$transaction(async (tx) => {
      const current = await tx.reservation.findFirst({
        where: { id: req.params.id, userId: req.auth!.id },
      });
      if (!current) throw new HttpError(404, "No encontramos esa reserva");
      if (current.status !== "PENDING_PAYMENT" && current.status !== "CONFIRMED") {
        throw new HttpError(409, "Esta reserva no se puede cancelar");
      }
      await tx.table.update({
        where: { id: current.tableId },
        data: { status: "AVAILABLE" },
      });
      return tx.reservation.update({
        where: { id: current.id },
        data: { status: "CANCELLED" },
        include: reservationInclude,
      });
    });
    res.json({ reservation: publicReservation(reservation) });
  }),
);
