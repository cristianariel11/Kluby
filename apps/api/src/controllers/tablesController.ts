import type { Request, Response } from "express";
import { badRequest, conflict, notFound, paramId, parse } from "../lib/http.js";
import { prisma } from "../lib/prisma.js";
import { getClubAccess } from "../middlewares/auth.js";
import { percentOf, shareOf } from "../utils/money.js";
import { tablesBulkSchema } from "../utils/validators.js";
import { loadEventForManager } from "./eventsController.js";

export type TableStatus = "AVAILABLE" | "HELD" | "RESERVED";

/** Mapa de mesas del evento con su estado en tiempo real. */
export async function listEventTables(req: Request, res: Response) {
  const id = paramId(req);
  const event = await prisma.eventNight.findUnique({
    where: { id },
    select: { id: true, clubId: true, isPublished: true, club: { select: { isActive: true } } },
  });
  if (!event) throw notFound("Evento no encontrado");
  if (!event.isPublished || !event.club.isActive) {
    const access = req.user ? await getClubAccess(req.user, event.clubId) : null;
    if (!access || (!access.isOwner && !access.isSuperAdmin && !access.memberRole)) throw notFound("Evento no encontrado");
  }

  const now = new Date();
  const [floors, tables] = await Promise.all([
    prisma.eventFloor.findMany({ where: { eventId: id }, orderBy: { floorIndex: "asc" } }),
    prisma.clubTable.findMany({
      where: { eventId: id },
      orderBy: [{ label: "asc" }],
      include: {
        reservations: {
          where: {
            OR: [
              { status: { in: ["CONFIRMED", "CHECKED_IN", "COMPLETED"] } },
              // Verificación lazy: un hold vencido no bloquea aunque el job todavía no lo haya marcado.
              { status: "PENDING_PAYMENT", expiresAt: { gt: now } },
            ],
          },
          select: {
            id: true,
            userId: true,
            status: true,
            mode: true,
            maxGuests: true,
            totalAmount: true,
            expiresAt: true,
            guests: { where: { status: { in: ["ACCEPTED_PENDING_PAYMENT", "CONFIRMED"] } }, select: { id: true } },
          },
        },
      },
    }),
  ]);

  const mapped = tables.map(({ reservations, ...table }) => {
    const active = reservations[0];
    let status: TableStatus = "AVAILABLE";
    if (active) status = active.status === "PENDING_PAYMENT" ? "HELD" : "RESERVED";
    const mine = Boolean(active && req.user && active.userId === req.user.id);
    return {
      ...table,
      depositAmount: percentOf(table.price, table.depositPercent).toNumber(),
      status,
      isMine: mine,
      heldUntil: status === "HELD" && mine ? active!.expiresAt : null,
      reservationId: mine ? active!.id : null,
      openTable:
        active && active.mode === "OPEN_TABLE" && status === "RESERVED"
          ? {
              reservationId: active.id,
              maxGuests: active.maxGuests,
              spotsLeft: Math.max(0, active.maxGuests - active.guests.length),
              shareAmount: shareOf(active.totalAmount, active.maxGuests).toNumber(),
            }
          : null,
    };
  });

  const summary = {
    total: mapped.length,
    available: mapped.filter((t) => t.status === "AVAILABLE").length,
    held: mapped.filter((t) => t.status === "HELD").length,
    reserved: mapped.filter((t) => t.status === "RESERVED").length,
  };

  res.json({
    eventId: id,
    generatedAt: now,
    summary,
    floors: floors.map((floor) => ({ ...floor, tables: mapped.filter((t) => t.floorId === floor.id) })),
    unassignedTables: mapped.filter((t) => !t.floorId),
  });
}

/**
 * Guarda el mapa 2D completo de un evento (reemplazo):
 * - mesas con id → se actualizan,
 * - mesas sin id → se crean,
 * - mesas que ya no vienen → se borran (si tienen reservas, 409).
 */
export async function bulkSaveTables(req: Request, res: Response) {
  const id = paramId(req);
  await loadEventForManager(req, id);
  const { tables, floors: floorZones } = parse(tablesBulkSchema, req.body);

  const floors = await prisma.eventFloor.findMany({ where: { eventId: id } });
  const floorById = new Map(floors.map((f) => [f.id, f]));
  floorZones?.forEach((f, index) => {
    if (!floorById.has(f.id)) throw badRequest(`Piso ${index + 1}: no pertenece a este evento`);
  });
  const floorByIndex = new Map(floors.map((f) => [f.floorIndex, f]));
  const existing = await prisma.clubTable.findMany({
    where: { eventId: id },
    select: { id: true, label: true, _count: { select: { reservations: true } } },
  });
  const existingIds = new Set(existing.map((t) => t.id));

  const resolved = tables.map((t, index) => {
    let floorId: string | null = null;
    if (t.floorId) {
      if (!floorById.has(t.floorId)) throw badRequest(`Mesa ${index + 1}: el piso no pertenece a este evento`);
      floorId = t.floorId;
    } else if (t.floorIndex) {
      const floor = floorByIndex.get(t.floorIndex);
      if (!floor) throw badRequest(`Mesa ${index + 1}: el piso ${t.floorIndex} no existe; crealo primero`);
      floorId = floor.id;
    }
    if (t.id && !existingIds.has(t.id)) throw badRequest(`Mesa ${index + 1}: no pertenece a este evento`);
    return { ...t, floorId };
  });

  const labelKeys = resolved.map((t) => `${t.floorId ?? "-"}|${t.label.toLowerCase()}`);
  const duplicated = labelKeys.find((k, i) => labelKeys.indexOf(k) !== i);
  if (duplicated) throw badRequest(`Hay dos mesas con la etiqueta "${duplicated.split("|")[1]}" en el mismo piso`);

  const keepIds = new Set(resolved.filter((t) => t.id).map((t) => t.id!));
  const toDelete = existing.filter((t) => !keepIds.has(t.id));
  const blocked = toDelete.filter((t) => t._count.reservations > 0);
  if (blocked.length) {
    throw conflict("Algunas mesas tienen reservas y no se pueden quitar del mapa", { tables: blocked.map((t) => t.label) });
  }

  await prisma.$transaction(async (tx) => {
    // Sectores: solo se tocan los pisos que vienen en el body (sin `floors`, quedan como estaban).
    for (const f of floorZones ?? []) {
      await tx.eventFloor.update({ where: { id: f.id }, data: { zones: f.zones } });
    }
    if (toDelete.length) await tx.clubTable.deleteMany({ where: { id: { in: toDelete.map((t) => t.id) } } });
    for (const t of resolved) {
      const data = {
        floorId: t.floorId,
        label: t.label,
        capacity: t.capacity,
        price: t.price,
        depositPercent: t.depositPercent,
        consumptionPercent: t.consumptionPercent,
        posX: t.posX,
        posY: t.posY,
      };
      if (t.id) await tx.clubTable.update({ where: { id: t.id }, data });
      else await tx.clubTable.create({ data: { ...data, eventId: id } });
    }
  });

  const [saved, savedFloors] = await Promise.all([
    prisma.clubTable.findMany({ where: { eventId: id }, orderBy: { label: "asc" } }),
    prisma.eventFloor.findMany({ where: { eventId: id }, orderBy: { floorIndex: "asc" } }),
  ]);
  res.json({ tables: saved, floors: savedFloors, deleted: toDelete.length });
}
