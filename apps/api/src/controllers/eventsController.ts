import type { Request, Response } from "express";
import type { Prisma } from "../generated/prisma/client.js";
import { badRequest, conflict, notFound, paramId, parse } from "../lib/http.js";
import { prisma } from "../lib/prisma.js";
import { staffUserSelect } from "../lib/serializers.js";
import { assertClubManager, assertClubStaff, authUser, getClubAccess } from "../middlewares/auth.js";
import { arMidnight, eventEndsAt, eventStartsAt } from "../utils/time.js";
import { eventCreateSchema, eventListQuery, eventUpdateSchema, floorCreateSchema, floorUpdateSchema } from "../utils/validators.js";

export const MAX_FLOORS = 3;

const ACTIVE_RESERVATION_FILTER = (now: Date): Prisma.ReservationWhereInput => ({
  OR: [{ status: { in: ["CONFIRMED", "CHECKED_IN"] } }, { status: "PENDING_PAYMENT", expiresAt: { gt: now } }],
});

function withSchedule<T extends { date: Date; startTime: string; endTime: string }>(event: T) {
  return { ...event, startsAt: eventStartsAt(event), endsAt: eventEndsAt(event) };
}

/** Carga el evento y verifica que el usuario lo pueda editar (dueño del boliche o SUPER_ADMIN). */
export async function loadEventForManager(req: Request, eventId: string) {
  const event = await prisma.eventNight.findUnique({ where: { id: eventId } });
  if (!event) throw notFound("Evento no encontrado");
  await assertClubManager(authUser(req), event.clubId);
  return event;
}

export async function listEvents(req: Request, res: Response) {
  const query = parse(eventListQuery, req.query);
  const today = arMidnight(new Date());
  const where: Prisma.EventNightWhereInput = {
    isPublished: true,
    club: { isActive: true, ...(query.zone ? { zone: query.zone } : {}) },
    clubId: query.clubId,
    ...(query.genre ? { genre: { contains: query.genre, mode: "insensitive" } } : {}),
    ...(query.q ? { name: { contains: query.q, mode: "insensitive" } } : {}),
    date: {
      gte: query.from ? arMidnight(query.from) : query.includePast ? undefined : today,
      lte: query.to ? arMidnight(query.to) : undefined,
    },
  };
  const events = await prisma.eventNight.findMany({
    where,
    orderBy: { date: query.includePast ? "desc" : "asc" },
    take: 100,
    include: {
      club: { select: { id: true, name: true, zone: true, address: true, logoUrl: true, plan: true } },
      floors: { orderBy: { floorIndex: "asc" }, select: { id: true, floorIndex: true, name: true } },
      tables: {
        select: {
          price: true,
          reservations: { where: { ...ACTIVE_RESERVATION_FILTER(new Date()) }, select: { id: true }, take: 1 },
        },
      },
    },
  });
  res.json({
    events: events.map(({ tables, ...event }) => ({
      ...withSchedule(event),
      tablesCount: tables.length,
      availableTables: tables.filter((t) => t.reservations.length === 0).length,
      minPrice: tables.length ? Math.min(...tables.map((t) => t.price.toNumber())) : null,
    })),
  });
}

/** Eventos de un boliche para el panel (incluye no publicados y pasados). */
export async function listClubEvents(req: Request, res: Response) {
  const clubId = paramId(req);
  await assertClubStaff(authUser(req), clubId);
  const events = await prisma.eventNight.findMany({
    where: { clubId },
    orderBy: { date: "desc" },
    include: {
      floors: { orderBy: { floorIndex: "asc" } },
      _count: { select: { tables: true, reservations: { where: ACTIVE_RESERVATION_FILTER(new Date()) } } },
    },
  });
  res.json({
    events: events.map(({ _count, ...e }) => ({ ...withSchedule(e), tablesCount: _count.tables, activeReservations: _count.reservations })),
  });
}

export async function getEvent(req: Request, res: Response) {
  const id = paramId(req);
  const event = await prisma.eventNight.findUnique({
    where: { id },
    include: {
      club: { select: { id: true, name: true, zone: true, address: true, logoUrl: true, contact: true, pointValue: true, refundPolicy: true, isActive: true } },
      floors: { orderBy: { floorIndex: "asc" } },
    },
  });
  if (!event) throw notFound("Evento no encontrado");
  if (!event.isPublished || !event.club.isActive) {
    if (!req.user) throw notFound("Evento no encontrado");
    const access = await getClubAccess(req.user, event.clubId);
    if (!access.isOwner && !access.isSuperAdmin && !access.memberRole) throw notFound("Evento no encontrado");
  }
  res.json({ event: withSchedule(event) });
}

export async function createEvent(req: Request, res: Response) {
  const input = parse(eventCreateSchema, req.body);
  await assertClubManager(authUser(req), input.clubId);
  if (input.date < arMidnight(new Date())) throw badRequest("La fecha del evento no puede ser anterior a hoy");
  const event = await prisma.eventNight.create({
    data: {
      clubId: input.clubId,
      name: input.name,
      date: input.date,
      startTime: input.startTime,
      endTime: input.endTime,
      genre: input.genre,
      description: input.description,
      flyerImageUrl: input.flyerImageUrl ?? null,
      isPublished: input.isPublished,
      // Todo evento arranca con un piso para poder dibujar el mapa.
      floors: { create: { floorIndex: 1, name: "Pista Principal" } },
    },
    include: { floors: true },
  });
  res.status(201).json({ event: withSchedule(event) });
}

export async function updateEvent(req: Request, res: Response) {
  const id = paramId(req);
  await loadEventForManager(req, id);
  const input = parse(eventUpdateSchema, req.body);
  const event = await prisma.eventNight.update({
    where: { id },
    data: input,
    include: { floors: { orderBy: { floorIndex: "asc" } } },
  });
  res.json({ event: withSchedule(event) });
}

/**
 * Borra el evento. Si tiene reservas activas responde 409.
 * Si solo tiene historial (reservas finalizadas/canceladas con pagos) se archiva (isPublished=false)
 * para no perder la facturación.
 */
export async function deleteEvent(req: Request, res: Response) {
  const id = paramId(req);
  await loadEventForManager(req, id);
  const now = new Date();
  const active = await prisma.reservation.count({ where: { eventId: id, ...ACTIVE_RESERVATION_FILTER(now) } });
  if (active) {
    throw conflict(`No se puede borrar: el evento tiene ${active} reserva(s) activa(s). Cancelalas primero.`, { activeReservations: active });
  }
  const history = await prisma.reservation.count({ where: { eventId: id } });
  if (history) {
    await prisma.eventNight.update({ where: { id }, data: { isPublished: false } });
    res.json({ ok: true, archived: true, message: "El evento tiene historial de reservas: se despublicó en lugar de borrarse" });
    return;
  }
  await prisma.eventNight.delete({ where: { id } });
  res.json({ ok: true, deleted: true });
}

// ───────────── Pisos ─────────────

export async function listFloors(req: Request, res: Response) {
  const id = paramId(req);
  const floors = await prisma.eventFloor.findMany({
    where: { eventId: id },
    orderBy: { floorIndex: "asc" },
    include: { _count: { select: { tables: true } } },
  });
  res.json({ floors: floors.map(({ _count, ...f }) => ({ ...f, tablesCount: _count.tables })) });
}

export async function createFloor(req: Request, res: Response) {
  const id = paramId(req);
  await loadEventForManager(req, id);
  const input = parse(floorCreateSchema, req.body);
  const floors = await prisma.eventFloor.findMany({ where: { eventId: id }, select: { floorIndex: true } });
  if (floors.length >= MAX_FLOORS) throw badRequest(`Un evento puede tener como máximo ${MAX_FLOORS} pisos`);
  const used = new Set(floors.map((f) => f.floorIndex));
  const floorIndex = input.floorIndex ?? [1, 2, 3].find((i) => !used.has(i))!;
  if (used.has(floorIndex)) throw conflict(`El piso ${floorIndex} ya existe en este evento`);
  const floor = await prisma.eventFloor.create({
    data: { eventId: id, floorIndex, name: input.name, backgroundImage: input.backgroundImage ?? null },
  });
  res.status(201).json({ floor });
}

export async function updateFloor(req: Request, res: Response) {
  const id = paramId(req);
  const floorId = paramId(req, "floorId");
  await loadEventForManager(req, id);
  const floor = await prisma.eventFloor.findFirst({ where: { id: floorId, eventId: id } });
  if (!floor) throw notFound("Piso no encontrado");
  const input = parse(floorUpdateSchema, req.body);
  res.json({ floor: await prisma.eventFloor.update({ where: { id: floorId }, data: input }) });
}

export async function deleteFloor(req: Request, res: Response) {
  const id = paramId(req);
  const floorId = paramId(req, "floorId");
  await loadEventForManager(req, id);
  const floor = await prisma.eventFloor.findFirst({ where: { id: floorId, eventId: id } });
  if (!floor) throw notFound("Piso no encontrado");
  const reserved = await prisma.reservation.count({ where: { table: { floorId }, ...ACTIVE_RESERVATION_FILTER(new Date()) } });
  if (reserved) throw conflict("El piso tiene mesas con reservas activas");
  await prisma.$transaction([
    prisma.clubTable.deleteMany({ where: { floorId, reservations: { none: {} } } }),
    prisma.eventFloor.delete({ where: { id: floorId } }),
  ]);
  res.json({ ok: true });
}

// ───────────── Reservas del evento (panel staff / puerta) ─────────────

export async function eventReservations(req: Request, res: Response) {
  const id = paramId(req);
  const event = await prisma.eventNight.findUnique({ where: { id }, select: { clubId: true } });
  if (!event) throw notFound("Evento no encontrado");
  await assertClubStaff(authUser(req), event.clubId);
  const reservations = await prisma.reservation.findMany({
    where: { eventId: id, status: { notIn: ["EXPIRED"] } },
    orderBy: { createdAt: "asc" },
    select: {
      id: true,
      code: true,
      mode: true,
      status: true,
      maxGuests: true,
      totalAmount: true,
      depositAmount: true,
      checkedInAt: true,
      confirmedAt: true,
      table: { select: { id: true, label: true, capacity: true, floor: { select: { name: true, floorIndex: true } } } },
      // Nunca dni en vistas de staff.
      user: { select: staffUserSelect },
      guests: {
        where: { status: { in: ["CONFIRMED", "ACCEPTED_PENDING_PAYMENT"] } },
        select: { id: true, status: true, checkedInAt: true, user: { select: staffUserSelect } },
      },
      payments: { select: { type: true, status: true, amount: true } },
    },
  });
  res.json({
    reservations: reservations.map(({ payments, ...r }) => {
      const paid = payments
        .filter((p) => p.type !== "REFUND" && (p.status === "APPROVED" || p.status === "REFUNDED"))
        .reduce((acc, p) => acc + p.amount.toNumber(), 0);
      const refunded = payments.filter((p) => p.type === "REFUND" && p.status === "APPROVED").reduce((acc, p) => acc + p.amount.toNumber(), 0);
      return { ...r, amountPaid: Math.round(paid * 100) / 100, amountRefunded: Math.round(refunded * 100) / 100 };
    }),
  });
}
