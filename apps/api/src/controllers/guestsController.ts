import type { Request, Response } from "express";
import { badRequest, conflict, forbidden, notFound, paramId, parse } from "../lib/http.js";
import { prisma } from "../lib/prisma.js";
import { peerUserSelect } from "../lib/serializers.js";
import { authUser } from "../middlewares/auth.js";
import { notify } from "../services/notificationService.js";
import { apiBaseUrl, startPayment } from "../services/paymentService.js";
import { dec, formatArs, shareOf } from "../utils/money.js";
import { eventStartsAt } from "../utils/time.js";
import { applySchema, guestPaySchema, respondSchema } from "../utils/validators.js";

const OCCUPYING = ["ACCEPTED_PENDING_PAYMENT", "CONFIRMED"] as const;

/** Postularse a una Mesa Abierta. */
export async function applyToOpenTable(req: Request, res: Response) {
  const id = paramId(req);
  const user = authUser(req);
  const { message } = parse(applySchema, req.body ?? {});

  const reservation = await prisma.reservation.findUnique({
    where: { id },
    include: { event: true, club: { select: { isActive: true } } },
  });
  if (!reservation || reservation.mode !== "OPEN_TABLE") throw notFound("Mesa Abierta no encontrada");
  if (reservation.status !== "CONFIRMED") throw conflict("La mesa no está recibiendo postulaciones");
  if (eventStartsAt(reservation.event) <= new Date()) throw badRequest("El evento ya empezó");
  if (reservation.userId === user.id) throw badRequest("Sos el anfitrión de esta mesa");

  const shareAmount = shareOf(reservation.totalAmount, reservation.maxGuests);
  const guest = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Reservation" WHERE id = ${id}::uuid FOR UPDATE`;
    const occupied = await tx.reservationGuest.count({ where: { reservationId: id, status: { in: [...OCCUPYING] } } });
    if (occupied >= reservation.maxGuests) throw conflict("La mesa ya no tiene lugares libres");

    const existing = await tx.reservationGuest.findUnique({ where: { reservationId_userId: { reservationId: id, userId: user.id } } });
    if (existing) {
      if (existing.status === "REJECTED") throw conflict("El anfitrión ya rechazó tu postulación a esta mesa");
      if (existing.status !== "CANCELLED") throw conflict("Ya te postulaste a esta mesa");
      return tx.reservationGuest.update({ where: { id: existing.id }, data: { status: "REQUESTED", shareAmount, ticketCode: null } });
    }
    return tx.reservationGuest.create({ data: { reservationId: id, userId: user.id, status: "REQUESTED", shareAmount } });
  });

  await notify({
    userId: reservation.userId,
    title: "Nueva postulación a tu mesa",
    message: `${user.fullName} quiere sumarse a tu mesa para ${reservation.event.name}.${message ? ` Mensaje: "${message}"` : ""}`,
    linkUrl: `/reservas/${id}`,
  });
  res.status(201).json({ guest });
}

/** El anfitrión acepta o rechaza una postulación. */
export async function respondToGuest(req: Request, res: Response) {
  const guestId = paramId(req, "guestId");
  const user = authUser(req);
  const { decision } = parse(respondSchema, req.body);

  const guest = await prisma.reservationGuest.findUnique({
    where: { id: guestId },
    include: { reservation: { include: { event: { select: { name: true } } } } },
  });
  if (!guest) throw notFound("Postulación no encontrada");
  if (guest.reservation.userId !== user.id) throw forbidden("Solo el anfitrión puede responder postulaciones");
  if (guest.status !== "REQUESTED") throw conflict(`La postulación ya fue respondida (${guest.status})`);
  if (!["CONFIRMED", "CHECKED_IN"].includes(guest.reservation.status)) throw conflict("La mesa ya no está activa");

  const updated = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Reservation" WHERE id = ${guest.reservationId}::uuid FOR UPDATE`;
    if (decision === "ACCEPT") {
      const occupied = await tx.reservationGuest.count({
        where: { reservationId: guest.reservationId, status: { in: [...OCCUPYING] } },
      });
      if (occupied >= guest.reservation.maxGuests) throw conflict("No quedan lugares libres en la mesa");
    }
    return tx.reservationGuest.update({
      where: { id: guestId },
      data: { status: decision === "ACCEPT" ? "ACCEPTED_PENDING_PAYMENT" : "REJECTED" },
      include: { user: { select: peerUserSelect } },
    });
  });

  await notify({
    userId: guest.userId,
    title: decision === "ACCEPT" ? "¡Te aceptaron en la mesa!" : "Postulación rechazada",
    message:
      decision === "ACCEPT"
        ? `Pagá tu parte (${formatArs(updated.shareAmount)}) para asegurar tu lugar en ${guest.reservation.event.name}.`
        : `El anfitrión no aceptó tu postulación para ${guest.reservation.event.name}.`,
    linkUrl: `/reservas/${guest.reservationId}`,
  });
  res.json({ guest: updated });
}

/** El invitado aceptado paga su parte y recibe su propio ticket QR. */
export async function payGuestShare(req: Request, res: Response) {
  const guestId = paramId(req, "guestId");
  const user = authUser(req);
  const { provider } = parse(guestPaySchema, req.body ?? {});

  const guest = await prisma.reservationGuest.findUnique({
    where: { id: guestId },
    include: { reservation: { include: { club: true, event: true, table: { select: { label: true } } } } },
  });
  if (!guest || guest.userId !== user.id) throw notFound("Lugar no encontrado");
  if (guest.status === "CONFIRMED") throw conflict("Ya pagaste tu lugar");
  if (guest.status !== "ACCEPTED_PENDING_PAYMENT") throw conflict("Tu postulación todavía no fue aceptada");
  if (eventStartsAt(guest.reservation.event) <= new Date()) throw badRequest("El evento ya empezó");

  // Tope: lo cobrado por la mesa (anfitrión + invitados) nunca supera su valor total.
  const collected = await prisma.payment.aggregate({
    where: { reservationId: guest.reservationId, status: "APPROVED", type: { in: ["DEPOSIT", "FULL", "GUEST_SHARE"] } },
    _sum: { amount: true },
  });
  if (dec(collected._sum.amount ?? 0).add(guest.shareAmount).gt(guest.reservation.totalAmount)) {
    throw conflict("Este pago superaría el valor total de la mesa. Consultá al anfitrión.");
  }

  const result = await startPayment({
    reservationId: guest.reservationId,
    guestId: guest.id,
    type: "GUEST_SHARE",
    amount: guest.shareAmount,
    plan: guest.reservation.club.plan,
    provider,
    title: `Kluby · ${guest.reservation.event.name} · Lugar en mesa ${guest.reservation.table.label}`,
    payerEmail: user.email,
    returnPath: `/app.html?reserva=${guest.reservationId}`,
    apiBase: apiBaseUrl(req),
  });

  const fresh = await prisma.reservationGuest.findUniqueOrThrow({ where: { id: guestId } });
  res.status(result.status === "APPROVED" ? 200 : 202).json({
    status: result.status,
    payment: result.payment,
    checkoutUrl: result.checkoutUrl ?? null,
    guest: fresh,
  });
}

/** El invitado se baja antes de pagar. */
export async function cancelGuest(req: Request, res: Response) {
  const guestId = paramId(req, "guestId");
  const user = authUser(req);
  const guest = await prisma.reservationGuest.findUnique({ where: { id: guestId } });
  if (!guest || guest.userId !== user.id) throw notFound("Lugar no encontrado");
  if (guest.status === "CONFIRMED") throw conflict("Tu lugar ya está pago; pedile al anfitrión o al boliche la baja");
  if (guest.status !== "REQUESTED" && guest.status !== "ACCEPTED_PENDING_PAYMENT") throw conflict(`La postulación está ${guest.status}`);
  const updated = await prisma.reservationGuest.update({ where: { id: guestId }, data: { status: "CANCELLED" } });
  res.json({ guest: updated });
}
