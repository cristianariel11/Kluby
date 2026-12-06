import type { Request, Response } from "express";
import type { Prisma } from "../generated/prisma/client.js";
import { badRequest, conflict, notFound, paramId, parse } from "../lib/http.js";
import { prisma } from "../lib/prisma.js";
import { layoutCopySchema } from "../utils/validators.js";
import { loadEventForManager } from "./eventsController.js";

const zonesCount = (zones: Prisma.JsonValue) => (Array.isArray(zones) ? zones.length : 0);

/** Otros eventos del mismo boliche con un mapa (mesas o sectores) para copiar. */
export async function listLayoutSources(req: Request, res: Response) {
  const id = paramId(req);
  const event = await loadEventForManager(req, id);
  const events = await prisma.eventNight.findMany({
    where: { clubId: event.clubId, id: { not: id } },
    orderBy: { date: "desc" },
    take: 50,
    select: {
      id: true,
      name: true,
      date: true,
      floors: { select: { zones: true } },
      _count: { select: { tables: true } },
    },
  });
  res.json({
    events: events
      .map((e) => ({
        id: e.id,
        name: e.name,
        date: e.date,
        floorsCount: e.floors.length,
        tablesCount: e._count.tables,
        zonesCount: e.floors.reduce((sum, f) => sum + zonesCount(f.zones), 0),
      }))
      .filter((e) => e.tablesCount + e.zonesCount > 0),
  });
}

/**
 * Reemplaza el mapa del evento (pisos, plano, sectores y mesas) por una copia del de otro evento
 * del mismo boliche. Bloqueado si el evento destino ya tiene mesas con reservas.
 */
export async function copyLayout(req: Request, res: Response) {
  const id = paramId(req);
  const target = await loadEventForManager(req, id);
  const { sourceEventId } = parse(layoutCopySchema, req.body);
  if (sourceEventId === id) throw badRequest("Elegí otro evento para copiar su mapa");

  const source = await prisma.eventNight.findUnique({
    where: { id: sourceEventId },
    select: { clubId: true, floors: { include: { tables: true } }, tables: { where: { floorId: null } } },
  });
  // Mismo mensaje que si no existiera: no se revelan eventos de otros boliches.
  if (!source || source.clubId !== target.clubId) throw notFound("Evento no encontrado");

  const reserved = await prisma.clubTable.count({ where: { eventId: id, reservations: { some: {} } } });
  if (reserved) throw conflict("Este evento ya tiene reservas: no se puede reemplazar su mapa");

  const tableData = (t: (typeof source.tables)[number]) => ({
    label: t.label,
    capacity: t.capacity,
    price: t.price,
    depositPercent: t.depositPercent,
    consumptionPercent: t.consumptionPercent,
    posX: t.posX,
    posY: t.posY,
  });

  await prisma.$transaction(async (tx) => {
    await tx.clubTable.deleteMany({ where: { eventId: id } });
    await tx.eventFloor.deleteMany({ where: { eventId: id } });
    for (const floor of source.floors) {
      await tx.eventFloor.create({
        data: {
          eventId: id,
          floorIndex: floor.floorIndex,
          name: floor.name,
          backgroundImage: floor.backgroundImage,
          zones: floor.zones ?? [],
          tables: { create: floor.tables.map((t) => ({ ...tableData(t), eventId: id })) },
        },
      });
    }
    if (source.tables.length) {
      await tx.clubTable.createMany({ data: source.tables.map((t) => ({ ...tableData(t), eventId: id })) });
    }
  });

  const [floors, tablesCount] = await Promise.all([
    prisma.eventFloor.findMany({ where: { eventId: id }, orderBy: { floorIndex: "asc" } }),
    prisma.clubTable.count({ where: { eventId: id } }),
  ]);
  res.json({ floors, tablesCount });
}
