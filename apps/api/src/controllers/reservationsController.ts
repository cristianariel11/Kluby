import type { Request, Response } from "express";
import type { Prisma } from "../generated/prisma/client.js";
import { badRequest, conflict, forbidden, HttpError, notFound, paramId, parse } from "../lib/http.js";
import { prisma, type Tx } from "../lib/prisma.js";
import { peerUserSelect, staffUserSelect } from "../lib/serializers.js";
import { assertClubStaff, authUser, getClubAccess } from "../middlewares/auth.js";
import { earnForReservation, getBalance, quoteRedemption, restoreRedeemedPoints } from "../services/loyaltyService.js";
import { notify, notifyMany } from "../services/notificationService.js";
import { apiBaseUrl, executeProviderRefunds, planRefund, recordRefunds, startPayment } from "../services/paymentService.js";
import { generateCode } from "../utils/crypto.js";
import { dec, formatArs, hostPayable, percentOf, round2, shareOf, sumDecimals } from "../utils/money.js";
import { quoteRefund } from "../utils/refundPolicy.js";
import { arMidnight, eventEndsAt, eventStartsAt, minutesFromNow } from "../utils/time.js";
import { checkinSchema, confirmSchema, holdSchema, holdUpdateSchema, openTablesQuery } from "../utils/validators.js";

const holdTtlMinutes = () => Number(process.env.RESERVATION_TTL_MINUTES ?? 10);

async function uniqueReservationCode(tx: Tx): Promise<string> {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const code = generateCode(8);
    const taken = await tx.reservation.findUnique({ where: { code }, select: { id: true } });
    if (!taken) return code;
  }
  throw new HttpError(500, "No se pudo generar el código de reserva");
}

const reservationDetailInclude = {
  club: { select: { id: true, name: true, address: true, zone: true, logoUrl: true, contact: true, plan: true, pointValue: true, refundPolicy: true } },
  event: { select: { id: true, name: true, date: true, startTime: true, endTime: true, genre: true, flyerImageUrl: true } },
  table: {
    select: { id: true, label: true, capacity: true, price: true, depositPercent: true, consumptionPercent: true, floor: { select: { id: true, name: true, floorIndex: true } } },
  },
  user: { select: peerUserSelect },
  guests: {
    select: { id: true, userId: true, status: true, shareAmount: true, ticketCode: true, user: { select: peerUserSelect } },
  },
  payments: {
    orderBy: { createdAt: "asc" },
    select: { id: true, guestId: true, type: true, status: true, amount: true, provider: true, createdAt: true },
  },
} satisfies Prisma.ReservationInclude;

type ReservationDetail = Prisma.ReservationGetPayload<{ include: typeof reservationDetailInclude }>;

/** Vista de una reserva según quién mira (anfitrión, invitado o staff). */
function presentReservation(reservation: ReservationDetail, viewerId: string, viewerIsStaff: boolean) {
  const isHost = reservation.userId === viewerId;
  const myGuest = reservation.guests.find((g) => g.userId === viewerId) ?? null;
  const paid = sumDecimals(
    reservation.payments.filter((p) => p.type !== "REFUND" && (p.status === "APPROVED" || p.status === "REFUNDED")).map((p) => p.amount),
  );
  const refunded = sumDecimals(reservation.payments.filter((p) => p.type === "REFUND" && p.status === "APPROVED").map((p) => p.amount));
  const occupiedSpots = reservation.guests.filter((g) => g.status === "CONFIRMED" || g.status === "ACCEPTED_PENDING_PAYMENT").length;

  return {
    id: reservation.id,
    code: isHost || viewerIsStaff ? reservation.code : null,
    mode: reservation.mode,
    status: reservation.status,
    maxGuests: reservation.maxGuests,
    spotsLeft: reservation.mode === "OPEN_TABLE" ? Math.max(0, reservation.maxGuests - occupiedSpots) : 0,
    shareAmount: reservation.mode === "OPEN_TABLE" ? shareOf(reservation.totalAmount, reservation.maxGuests) : null,
    totalAmount: reservation.totalAmount,
    depositAmount: reservation.depositAmount,
    // Lo que el anfitrión puede pagar al confirmar (en Mesa Abierta, nunca más que su parte).
    hostPayable: hostPayable(reservation),
    loyaltyPointsRedeemed: reservation.loyaltyPointsRedeemed,
    loyaltyDiscount: round2(dec(reservation.loyaltyPointsRedeemed).mul(reservation.club.pointValue)),
    amountPaid: round2(paid),
    amountRefunded: round2(refunded),
    expiresAt: reservation.expiresAt,
    checkedInAt: reservation.checkedInAt,
    confirmedAt: reservation.confirmedAt,
    createdAt: reservation.createdAt,
    startsAt: eventStartsAt(reservation.event),
    endsAt: eventEndsAt(reservation.event),
    club: reservation.club,
    event: reservation.event,
    table: reservation.table,
    host: reservation.user,
    isHost,
    myGuest,
    // El anfitrión y el staff ven a todos los postulantes; un invitado ve solo a los confirmados.
    guests:
      isHost || viewerIsStaff
        ? reservation.guests
        : reservation.guests.filter((g) => g.status === "CONFIRMED" || g.userId === viewerId).map((g) => ({ ...g, ticketCode: g.userId === viewerId ? g.ticketCode : null })),
    payments: isHost || viewerIsStaff ? reservation.payments : reservation.payments.filter((p) => p.guestId && p.guestId === myGuest?.id),
  };
}

async function loadReservationForViewer(req: Request, id: string) {
  const user = authUser(req);
  const reservation = await prisma.reservation.findUnique({ where: { id }, include: reservationDetailInclude });
  if (!reservation) throw notFound("Reserva no encontrada");
  const isHost = reservation.userId === user.id;
  const isGuest = reservation.guests.some((g) => g.userId === user.id);
  let isStaff = false;
  if (!isHost && !isGuest) {
    const access = await getClubAccess(user, reservation.clubId);
    isStaff = access.isOwner || access.isSuperAdmin || Boolean(access.memberRole);
    if (!isStaff) throw notFound("Reserva no encontrada");
  }
  return { reservation, user, isHost, isGuest, isStaff };
}

/** Valida y debita un canje de puntos sobre el precio de la mesa. Devuelve puntos y descuento. */
async function applyRedemption(tx: Tx, params: { userId: string; clubId: string; reservationId: string; points: number; pointValue: Prisma.Decimal; price: Prisma.Decimal }) {
  if (params.points <= 0) return { points: 0, discount: dec(0) };
  const balance = await getBalance(params.userId, params.clubId, tx);
  const quote = quoteRedemption({ points: params.points, balance, pointValue: params.pointValue, baseAmount: params.price });
  await tx.loyaltyTransaction.create({
    data: { userId: params.userId, clubId: params.clubId, reservationId: params.reservationId, type: "REDEEMED", points: quote.points },
  });
  return { points: quote.points, discount: quote.discount };
}

// ───────────── Hold (inicio de checkout) ─────────────

export async function holdTable(req: Request, res: Response) {
  const user = authUser(req);
  const input = parse(holdSchema, req.body);
  const now = new Date();

  const table = await prisma.clubTable.findUnique({
    where: { id: input.tableId },
    include: { event: { include: { club: true } } },
  });
  if (!table) throw notFound("Mesa no encontrada");
  const { event } = table;
  if (!event.isPublished || !event.club.isActive) throw badRequest("El evento no está disponible");
  if (eventStartsAt(event) <= now) throw badRequest("El evento ya empezó; no se puede reservar");

  if (input.mode === "OPEN_TABLE") {
    if (input.maxGuests < 1) throw badRequest("En Mesa Abierta indicá cuántos invitados buscás (maxGuests ≥ 1)");
    if (input.maxGuests > table.capacity - 1) throw badRequest(`La mesa admite hasta ${table.capacity - 1} invitados además del anfitrión`);
  }

  const reservation = await prisma.$transaction(async (tx) => {
    // Bloqueo de la fila de la mesa: dos checkouts simultáneos no pueden pasar el chequeo a la vez.
    await tx.$queryRaw`SELECT id FROM "ClubTable" WHERE id = ${table.id}::uuid FOR UPDATE`;

    const active = await tx.reservation.findFirst({
      where: {
        tableId: table.id,
        OR: [{ status: { in: ["CONFIRMED", "CHECKED_IN"] } }, { status: "PENDING_PAYMENT", expiresAt: { gt: now } }],
      },
    });
    if (active) {
      if (active.userId === user.id && active.status === "PENDING_PAYMENT") return active; // reintento del mismo usuario
      throw conflict("La mesa ya está reservada o en proceso de pago por otra persona");
    }

    const created = await tx.reservation.create({
      data: {
        code: await uniqueReservationCode(tx),
        userId: user.id,
        clubId: event.clubId,
        eventId: event.id,
        tableId: table.id,
        mode: input.mode,
        status: "PENDING_PAYMENT",
        maxGuests: input.mode === "OPEN_TABLE" ? input.maxGuests : 0,
        totalAmount: table.price,
        depositAmount: percentOf(table.price, table.depositPercent),
        expiresAt: minutesFromNow(holdTtlMinutes()),
      },
    });
    // Puntos: se validan contra el saldo actual y se debitan dentro de la misma transacción.
    if (input.loyaltyPointsToRedeem > 0) {
      const { points, discount } = await applyRedemption(tx, {
        userId: user.id,
        clubId: event.clubId,
        reservationId: created.id,
        points: input.loyaltyPointsToRedeem,
        pointValue: event.club.pointValue,
        price: table.price,
      });
      const totalAmount = round2(dec(table.price).sub(discount));
      return tx.reservation.update({
        where: { id: created.id },
        data: { loyaltyPointsRedeemed: points, totalAmount, depositAmount: percentOf(totalAmount, table.depositPercent) },
      });
    }
    return created;
  });

  const detail = await prisma.reservation.findUniqueOrThrow({ where: { id: reservation.id }, include: reservationDetailInclude });
  res.status(201).json({
    reservation: presentReservation(detail, user.id, false),
    holdMinutes: holdTtlMinutes(),
    expiresAt: reservation.expiresAt,
  });
}

/**
 * Ajusta un hold vigente desde el paso de confirmación:
 * Mesa Abierta (mode/maxGuests) y canje de Kluby Points, recalculando los montos.
 */
export async function updateHold(req: Request, res: Response) {
  const id = paramId(req);
  const user = authUser(req);
  const input = parse(holdUpdateSchema, req.body);

  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Reservation" WHERE id = ${id}::uuid FOR UPDATE`;
    const reservation = await tx.reservation.findUnique({ where: { id }, include: { table: true, club: true } });
    if (!reservation || reservation.userId !== user.id) throw notFound("Reserva no encontrada");
    if (reservation.status !== "PENDING_PAYMENT") throw conflict(`La reserva está ${reservation.status}`);
    if (!reservation.expiresAt || reservation.expiresAt <= new Date()) {
      throw new HttpError(410, "El tiempo para pagar venció. Volvé a reservar la mesa.");
    }

    const mode = input.mode ?? reservation.mode;
    const maxGuests = mode === "OPEN_TABLE" ? (input.maxGuests ?? Math.max(1, reservation.maxGuests)) : 0;
    if (mode === "OPEN_TABLE" && (maxGuests < 1 || maxGuests > reservation.table.capacity - 1)) {
      throw badRequest(`La mesa admite entre 1 y ${reservation.table.capacity - 1} invitados`);
    }

    const requestedPoints = input.loyaltyPointsToRedeem ?? reservation.loyaltyPointsRedeemed;
    await restoreRedeemedPoints(tx, id, 100);
    const { points, discount } = await applyRedemption(tx, {
      userId: user.id,
      clubId: reservation.clubId,
      reservationId: id,
      points: requestedPoints,
      pointValue: reservation.club.pointValue,
      price: reservation.table.price,
    });
    const totalAmount = round2(dec(reservation.table.price).sub(discount));
    await tx.reservation.update({
      where: { id },
      data: {
        mode,
        maxGuests,
        loyaltyPointsRedeemed: points,
        totalAmount,
        depositAmount: percentOf(totalAmount, reservation.table.depositPercent),
      },
    });
  });

  const detail = await prisma.reservation.findUniqueOrThrow({ where: { id }, include: reservationDetailInclude });
  res.json({ reservation: presentReservation(detail, user.id, false) });
}

// ───────────── Confirmación / pago ─────────────

export async function confirmReservation(req: Request, res: Response) {
  const id = paramId(req);
  const user = authUser(req);
  const input = parse(confirmSchema, req.body ?? {});
  const reservation = await prisma.reservation.findUnique({
    where: { id },
    include: { club: true, event: true, table: true },
  });
  if (!reservation || reservation.userId !== user.id) throw notFound("Reserva no encontrada");
  if (reservation.status === "CONFIRMED") throw conflict("La reserva ya está confirmada");
  if (reservation.status !== "PENDING_PAYMENT") throw conflict(`La reserva está ${reservation.status}`);
  if (!reservation.expiresAt || reservation.expiresAt <= new Date()) {
    throw new HttpError(410, "El tiempo para pagar venció. Volvé a reservar la mesa.");
  }

  const pendingMp = await prisma.payment.findFirst({
    where: { reservationId: id, status: "PENDING", type: { in: ["DEPOSIT", "FULL"] } },
  });
  if (pendingMp && input.provider === "DEMO") {
    await prisma.payment.update({ where: { id: pendingMp.id }, data: { status: "REJECTED" } });
  }

  if (input.paymentType === "SHARE" && reservation.mode !== "OPEN_TABLE") {
    throw badRequest("El pago de «tu parte» solo existe en Mesa Abierta; elegí seña o total");
  }
  // En Mesa Abierta el anfitrión paga la seña (con tope en su parte) o su parte proporcional, nunca el total.
  const kind = input.paymentType === "DEPOSIT" ? "DEPOSIT" : "FULL";
  const amount = hostPayable(reservation)[kind];
  const label = kind === "DEPOSIT" ? "seña" : reservation.mode === "OPEN_TABLE" ? "parte del anfitrión" : "total";
  if (input.provider === "MERCADOPAGO") {
    // Se da margen para completar el checkout de Mercado Pago.
    await prisma.reservation.update({
      where: { id },
      data: { expiresAt: minutesFromNow(Math.max(holdTtlMinutes(), 30)) },
    });
  }
  const result = await startPayment({
    reservationId: id,
    type: kind,
    amount,
    plan: reservation.club.plan,
    provider: input.provider,
    title: `Kluby · ${reservation.event.name} · Mesa ${reservation.table.label} (${label})`,
    payerEmail: user.email,
    returnPath: `/app.html?reserva=${id}`,
    apiBase: apiBaseUrl(req),
  });

  const detail = await prisma.reservation.findUniqueOrThrow({ where: { id }, include: reservationDetailInclude });
  res.status(result.status === "APPROVED" ? 200 : 202).json({
    status: result.status,
    payment: result.payment,
    checkoutUrl: result.checkoutUrl ?? null,
    preferenceId: result.preferenceId ?? null,
    reservation: presentReservation(detail, user.id, false),
  });
}

// ───────────── Consultas ─────────────

export async function myReservations(req: Request, res: Response) {
  const user = authUser(req);
  const [hosted, joined] = await Promise.all([
    prisma.reservation.findMany({
      where: { userId: user.id, status: { not: "EXPIRED" } },
      include: reservationDetailInclude,
      orderBy: { event: { date: "desc" } },
    }),
    prisma.reservation.findMany({
      where: { guests: { some: { userId: user.id } } },
      include: reservationDetailInclude,
      orderBy: { event: { date: "desc" } },
    }),
  ]);
  const now = new Date();
  const all = [...hosted, ...joined].map((r) => presentReservation(r, user.id, false));
  const isUpcoming = (r: (typeof all)[number]) => r.endsAt > now && r.status !== "CANCELLED" && r.status !== "EXPIRED";
  res.json({
    upcoming: all.filter(isUpcoming).sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime()),
    past: all.filter((r) => !isUpcoming(r)),
    hosted: hosted.map((r) => r.id),
    joined: joined.map((r) => r.id),
  });
}

export async function getReservation(req: Request, res: Response) {
  const id = paramId(req);
  const { reservation, user, isStaff } = await loadReservationForViewer(req, id);
  res.json({ reservation: presentReservation(reservation, user.id, isStaff) });
}

/** Mesas Abiertas publicadas para eventos futuros (con lugares libres o con postulación propia). */
export async function listOpenTables(req: Request, res: Response) {
  const query = parse(openTablesQuery, req.query);
  const reservations = await prisma.reservation.findMany({
    where: {
      mode: "OPEN_TABLE",
      status: "CONFIRMED",
      eventId: query.eventId,
      clubId: query.clubId,
      event: { isPublished: true, date: { gte: arMidnight(new Date()) } },
      club: { isActive: true, ...(query.zone ? { zone: query.zone } : {}) },
    },
    orderBy: { event: { date: "asc" } },
    select: {
      id: true,
      maxGuests: true,
      totalAmount: true,
      user: { select: peerUserSelect },
      club: { select: { id: true, name: true, zone: true, logoUrl: true } },
      event: { select: { id: true, name: true, date: true, startTime: true, endTime: true, genre: true, flyerImageUrl: true } },
      table: { select: { id: true, label: true, capacity: true, floor: { select: { name: true } } } },
      guests: { select: { id: true, userId: true, status: true, ticketCode: true } },
    },
  });
  const viewerId = req.user?.id;
  const items = reservations
    .map((r) => {
      const occupied = r.guests.filter((g) => g.status === "CONFIRMED" || g.status === "ACCEPTED_PENDING_PAYMENT").length;
      const mine = viewerId ? r.guests.find((g) => g.userId === viewerId) : undefined;
      return {
        id: r.id,
        host: r.user,
        club: r.club,
        event: { ...r.event, startsAt: eventStartsAt(r.event) },
        table: r.table,
        maxGuests: r.maxGuests,
        spotsLeft: Math.max(0, r.maxGuests - occupied),
        shareAmount: shareOf(r.totalAmount, r.maxGuests),
        pendingRequests: r.guests.filter((g) => g.status === "REQUESTED").length,
        isMine: r.user.id === viewerId,
        myApplicationStatus: mine?.status ?? null,
        myGuestId: mine?.id ?? null,
        myTicketCode: mine?.status === "CONFIRMED" ? mine.ticketCode : null,
      };
    })
    .filter((r) => r.event.startsAt > new Date() && (r.spotsLeft > 0 || r.myApplicationStatus !== null || r.isMine));
  res.json({ openTables: items });
}

// ───────────── Cancelación con reintegro ─────────────

export async function cancelReservation(req: Request, res: Response) {
  const id = paramId(req);
  const user = authUser(req);
  const reservation = await prisma.reservation.findUnique({
    where: { id },
    include: { club: true, event: true, table: true, payments: true, guests: true },
  });
  if (!reservation) throw notFound("Reserva no encontrada");

  const isHost = reservation.userId === user.id;
  let byClub = false;
  if (!isHost) {
    const access = await getClubAccess(user, reservation.clubId);
    byClub = access.isOwner || access.isSuperAdmin;
    if (!byClub) throw forbidden("Solo el anfitrión o el dueño del boliche pueden cancelar la reserva");
  }

  // Hold sin pagar: se libera la mesa y vuelven los puntos.
  if (reservation.status === "PENDING_PAYMENT") {
    await prisma.$transaction(async (tx) => {
      await tx.reservation.update({ where: { id }, data: { status: "CANCELLED", expiresAt: null } });
      await restoreRedeemedPoints(tx, id, 100);
      await tx.payment.updateMany({ where: { reservationId: id, status: "PENDING" }, data: { status: "REJECTED" } });
    });
    res.json({ ok: true, status: "CANCELLED", refund: { percent: 0, amount: 0 }, pointsRestored: reservation.loyaltyPointsRedeemed });
    return;
  }
  if (reservation.status !== "CONFIRMED") throw conflict(`No se puede cancelar una reserva ${reservation.status}`);

  const start = eventStartsAt(reservation.event);
  if (start <= new Date()) throw badRequest("El evento ya empezó; la reserva no se puede cancelar");

  // Si cancela el boliche se devuelve el 100%; si cancela el cliente se aplica la política.
  const quote = byClub
    ? { refundPercent: 100, hoursBefore: Math.round(((start.getTime() - Date.now()) / 3_600_000) * 10) / 10, appliedTier: null }
    : quoteRefund(reservation.club.refundPolicy, start);

  const approved = reservation.payments.filter((p) => p.status === "APPROVED" && p.type !== "REFUND");
  const hostRefunds = approved.filter((p) => !p.guestId && (p.type === "DEPOSIT" || p.type === "FULL")).map((p) => planRefund(p, quote.refundPercent));
  // Los invitados de Mesa Abierta no eligieron cancelar: recuperan el 100% de su parte.
  const guestRefunds = approved.filter((p) => p.type === "GUEST_SHARE").map((p) => planRefund(p, 100));
  const allRefunds = [...hostRefunds, ...guestRefunds];

  await executeProviderRefunds(allRefunds);
  const pointsRestored = await prisma.$transaction(async (tx) => {
    await tx.reservation.update({ where: { id }, data: { status: "CANCELLED" } });
    await tx.reservationGuest.updateMany({
      where: { reservationId: id, status: { in: ["REQUESTED", "ACCEPTED_PENDING_PAYMENT", "CONFIRMED"] } },
      data: { status: "CANCELLED" },
    });
    await recordRefunds(tx, allRefunds);
    return restoreRedeemedPoints(tx, id, quote.refundPercent);
  });

  const hostRefundAmount = round2(sumDecimals(hostRefunds.map((r) => r.amount)));
  await notifyMany([
    {
      userId: reservation.userId,
      title: "Reserva cancelada",
      message: byClub
        ? `${reservation.club.name} canceló tu reserva para ${reservation.event.name}. Se reintegra el 100% (${formatArs(hostRefundAmount)}).`
        : `Cancelaste tu reserva para ${reservation.event.name}. Reintegro: ${quote.refundPercent}% (${formatArs(hostRefundAmount)}).`,
      linkUrl: `/reservas/${id}`,
    },
    ...reservation.guests
      .filter((g) => g.status !== "REJECTED" && g.status !== "CANCELLED")
      .map((g) => ({
        userId: g.userId,
        title: "La mesa se canceló",
        message: `La mesa a la que te sumaste para ${reservation.event.name} se canceló. Si pagaste tu parte, se reintegra completa.`,
        linkUrl: `/reservas/${id}`,
      })),
  ]);

  res.json({
    ok: true,
    status: "CANCELLED",
    refund: {
      percent: quote.refundPercent,
      hoursBefore: quote.hoursBefore,
      appliedTier: quote.appliedTier,
      amount: hostRefundAmount,
      guestRefunds: round2(sumDecimals(guestRefunds.map((r) => r.amount))),
    },
    pointsRestored,
  });
}

/** Vista previa del reintegro antes de cancelar. */
export async function cancelQuote(req: Request, res: Response) {
  const id = paramId(req);
  const user = authUser(req);
  const reservation = await prisma.reservation.findUnique({ where: { id }, include: { club: true, event: true, payments: true } });
  if (!reservation || reservation.userId !== user.id) throw notFound("Reserva no encontrada");
  const quote = quoteRefund(reservation.club.refundPolicy, eventStartsAt(reservation.event));
  const paid = sumDecimals(
    reservation.payments.filter((p) => p.status === "APPROVED" && !p.guestId && (p.type === "DEPOSIT" || p.type === "FULL")).map((p) => p.amount),
  );
  res.json({ ...quote, amountPaid: round2(paid), refundAmount: percentOf(paid, quote.refundPercent), policy: reservation.club.refundPolicy });
}

// ───────────── Puerta: check-in y cierre ─────────────

/** Valida un QR: código de reserva (anfitrión) o ticketCode de un invitado de Mesa Abierta. */
export async function checkin(req: Request, res: Response) {
  const user = authUser(req);
  const { code, eventId } = parse(checkinSchema, req.body);
  const normalized = code.toUpperCase();

  const reservationInclude = {
    event: true,
    table: { select: { label: true, capacity: true, floor: { select: { name: true } } } },
    user: { select: staffUserSelect },
  } satisfies Prisma.ReservationInclude;
  const guest = await prisma.reservationGuest.findUnique({
    where: { ticketCode: normalized },
    include: { user: { select: staffUserSelect }, reservation: { include: reservationInclude } },
  });
  const reservation = guest
    ? guest.reservation
    : await prisma.reservation.findUnique({ where: { code: normalized }, include: reservationInclude });
  if (!reservation) throw notFound("Código inválido: no corresponde a ninguna reserva");

  await assertClubStaff(user, reservation.clubId, ["PUERTA", "STAFF"]);
  if (eventId && reservation.eventId !== eventId) {
    throw conflict(`El código es de otro evento: ${reservation.event.name}`);
  }

  const now = new Date();
  const opensAt = new Date(eventStartsAt(reservation.event).getTime() - 2 * 3_600_000);
  if (now < opensAt) throw badRequest("Todavía no abrió la puerta para este evento");
  if (now > eventEndsAt(reservation.event)) throw badRequest("El evento ya terminó");

  const summary = {
    id: reservation.id,
    status: reservation.status,
    mode: reservation.mode,
    table: reservation.table.label,
    floor: reservation.table.floor?.name ?? null,
    capacity: reservation.table.capacity,
    event: reservation.event.name,
    eventId: reservation.eventId,
    host: reservation.user,
  };

  if (guest) {
    if (guest.status !== "CONFIRMED") throw conflict("El ticket del invitado no está pago o fue cancelado");
    if (!["CONFIRMED", "CHECKED_IN"].includes(reservation.status)) throw conflict(`La mesa está ${reservation.status}`);
    if (guest.checkedInAt) {
      res.json({ valid: true, type: "GUEST", alreadyCheckedIn: true, checkedInAt: guest.checkedInAt, guest: { id: guest.id, user: guest.user }, reservation: summary });
      return;
    }
    // Marca condicionada: dos escaneos simultáneos del mismo ticket no entran los dos.
    const marked = await prisma.reservationGuest.updateMany({ where: { id: guest.id, checkedInAt: null }, data: { checkedInAt: now } });
    if (!marked.count) {
      res.json({ valid: true, type: "GUEST", alreadyCheckedIn: true, checkedInAt: now, guest: { id: guest.id, user: guest.user }, reservation: summary });
      return;
    }
    res.json({ valid: true, type: "GUEST", checkedInAt: now, guest: { id: guest.id, user: guest.user }, reservation: summary });
    return;
  }

  if (reservation.status === "CHECKED_IN") {
    res.json({ valid: true, type: "HOST", alreadyCheckedIn: true, checkedInAt: reservation.checkedInAt, reservation: summary });
    return;
  }
  if (reservation.status !== "CONFIRMED") throw conflict(`La reserva está ${reservation.status}`);

  const updated = await prisma.reservation.update({
    where: { id: reservation.id },
    data: { status: "CHECKED_IN", checkedInAt: now },
    select: { id: true, code: true, status: true, checkedInAt: true, mode: true, maxGuests: true, user: { select: staffUserSelect } },
  });
  await notify({
    userId: reservation.userId,
    title: "¡Bienvenido!",
    message: `Ingresaste a ${reservation.event.name}. Tu mesa ${reservation.table.label} te espera.`,
    linkUrl: `/reservas/${reservation.id}`,
  });
  res.json({ valid: true, type: "HOST", reservation: { ...summary, ...updated, table: reservation.table.label, host: updated.user } });
}

/** Cierre de mesa (rol PUERTA): COMPLETED + Kluby Points para el anfitrión. */
export async function completeReservation(req: Request, res: Response) {
  const id = paramId(req);
  const user = authUser(req);
  const reservation = await prisma.reservation.findUnique({
    where: { id },
    include: { club: true, event: { select: { name: true } }, orders: { where: { status: { in: ["PAID", "DELIVERED"] } } } },
  });
  if (!reservation) throw notFound("Reserva no encontrada");
  await assertClubStaff(user, reservation.clubId, ["PUERTA"]);
  if (reservation.status === "COMPLETED") throw conflict("La mesa ya estaba cerrada");
  if (reservation.status !== "CHECKED_IN") throw conflict("Solo se puede cerrar una mesa que hizo check-in");

  // Base de puntos: valor de la mesa + consumos pagos en la app.
  const spend = dec(reservation.totalAmount).add(sumDecimals(reservation.orders.map((o) => o.total)));
  const points = await prisma.$transaction(async (tx) => {
    const updated = await tx.reservation.updateMany({ where: { id, status: "CHECKED_IN" }, data: { status: "COMPLETED" } });
    if (!updated.count) throw conflict("La reserva cambió de estado");
    return earnForReservation(tx, {
      userId: reservation.userId,
      clubId: reservation.clubId,
      reservationId: id,
      spend,
      pointValue: reservation.club.pointValue,
    });
  });
  if (points > 0) {
    await notify({
      userId: reservation.userId,
      title: "¡Sumaste Kluby Points!",
      message: `Ganaste ${points} puntos en ${reservation.club.name} por tu noche en ${reservation.event.name}.`,
      linkUrl: "/puntos",
    });
  }
  res.json({ ok: true, status: "COMPLETED", pointsEarned: points, balance: await getBalance(reservation.userId, reservation.clubId) });
}
