import { Router } from "express";
import { z } from "zod";
import { asyncHandler, HttpError, parseBody, slugify } from "../lib/http";
import { prisma } from "../lib/prisma";
import { publicClub, publicEvent, publicReservation, publicTable } from "../lib/present";
import { requireAuth, requireRole } from "../middleware/auth";

const clubSchema = z.object({
  name: z.string().trim().min(2, "El nombre del boliche es muy corto"),
  city: z.string().trim().min(2, "Indicá la ciudad"),
  address: z.string().trim().min(4, "Indicá la dirección"),
  description: z.string().trim().min(10, "La descripción necesita al menos 10 caracteres"),
});

const eventSchema = z.object({
  name: z.string().trim().min(2, "El nombre de la fecha es muy corto"),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "La fecha tiene que ser AAAA-MM-DD"),
  startTime: z.string().regex(/^\d{2}:\d{2}$/, "La hora tiene que ser HH:MM"),
});

const statusSchema = z.object({
  status: z.enum(["DRAFT", "PUBLISHED"]),
});

const tableSchema = z.object({
  name: z.string().trim().min(1, "La mesa necesita un nombre"),
  capacity: z.number().int().min(1, "La capacidad mínima es 1").max(40, "La capacidad máxima es 40"),
  price: z.number().int().min(0, "El precio no puede ser negativo"),
  zone: z.string().trim().min(1, "Indicá la zona"),
});

async function ownedClub(ownerId: string) {
  const club = await prisma.club.findFirst({ where: { ownerId } });
  if (!club) throw new HttpError(404, "Todavía no cargaste tu boliche");
  return club;
}

async function ownedEvent(ownerId: string, eventId: string) {
  const event = await prisma.event.findFirst({
    where: { id: eventId, club: { ownerId } },
    include: { club: true, tables: { orderBy: [{ zone: "asc" }, { name: "asc" }] } },
  });
  if (!event) throw new HttpError(404, "No encontramos esa fecha");
  return event;
}

export const ownerRouter = Router();

ownerRouter.use(requireAuth, requireRole("OWNER"));

ownerRouter.get(
  "/club",
  asyncHandler(async (req, res) => {
    const club = await prisma.club.findFirst({ where: { ownerId: req.auth!.id } });
    res.json({ club: club ? publicClub(club) : null });
  }),
);

ownerRouter.post(
  "/club",
  asyncHandler(async (req, res) => {
    const existing = await prisma.club.findFirst({ where: { ownerId: req.auth!.id } });
    if (existing) throw new HttpError(409, "Ya tenés un boliche cargado");
    const input = parseBody(clubSchema, req.body);
    let slug = slugify(input.name);
    const taken = await prisma.club.findUnique({ where: { slug } });
    if (taken) slug = `${slug}-${req.auth!.id.slice(-4)}`;
    const club = await prisma.club.create({
      data: { ...input, slug, ownerId: req.auth!.id },
    });
    res.status(201).json({ club: publicClub(club) });
  }),
);

ownerRouter.patch(
  "/club",
  asyncHandler(async (req, res) => {
    const club = await ownedClub(req.auth!.id);
    const input = parseBody(clubSchema, req.body);
    const updated = await prisma.club.update({
      where: { id: club.id },
      data: input,
    });
    res.json({ club: publicClub(updated) });
  }),
);

ownerRouter.get(
  "/events",
  asyncHandler(async (req, res) => {
    const club = await ownedClub(req.auth!.id);
    const events = await prisma.event.findMany({
      where: { clubId: club.id },
      orderBy: [{ date: "asc" }, { startTime: "asc" }],
      include: { tables: true },
    });
    res.json({ events: events.map(publicEvent) });
  }),
);

ownerRouter.post(
  "/events",
  asyncHandler(async (req, res) => {
    const club = await ownedClub(req.auth!.id);
    const input = parseBody(eventSchema, req.body);
    const event = await prisma.event.create({
      data: { ...input, clubId: club.id },
      include: { tables: true, club: true },
    });
    res.status(201).json({ event: publicEvent(event) });
  }),
);

ownerRouter.get(
  "/events/:id",
  asyncHandler(async (req, res) => {
    const event = await ownedEvent(req.auth!.id, req.params.id);
    const reservations = await prisma.reservation.findMany({
      where: { table: { eventId: event.id }, status: { not: "CANCELLED" } },
      orderBy: { createdAt: "desc" },
      include: {
        user: true,
        payment: true,
        table: { include: { event: { include: { club: true } } } },
      },
    });
    res.json({
      event: publicEvent(event),
      reservations: reservations.map(publicReservation),
    });
  }),
);

ownerRouter.patch(
  "/events/:id",
  asyncHandler(async (req, res) => {
    const event = await ownedEvent(req.auth!.id, req.params.id);
    const input = parseBody(eventSchema.partial().merge(statusSchema.partial()), req.body);
    if (input.status === "PUBLISHED" && event.tables.length === 0) {
      throw new HttpError(400, "Cargá al menos una mesa antes de publicar");
    }
    const updated = await prisma.event.update({
      where: { id: event.id },
      data: input,
      include: { tables: { orderBy: [{ zone: "asc" }, { name: "asc" }] }, club: true },
    });
    res.json({ event: publicEvent(updated) });
  }),
);

ownerRouter.post(
  "/events/:id/tables",
  asyncHandler(async (req, res) => {
    const event = await ownedEvent(req.auth!.id, req.params.id);
    const input = parseBody(tableSchema, req.body);
    const table = await prisma.table.create({
      data: { ...input, eventId: event.id },
    });
    res.status(201).json({ table: publicTable(table) });
  }),
);

ownerRouter.patch(
  "/tables/:id",
  asyncHandler(async (req, res) => {
    const table = await prisma.table.findFirst({
      where: { id: req.params.id, event: { club: { ownerId: req.auth!.id } } },
    });
    if (!table) throw new HttpError(404, "No encontramos esa mesa");
    if (table.status !== "AVAILABLE") {
      throw new HttpError(409, "Esa mesa ya tiene una reserva y no se puede editar");
    }
    const input = parseBody(tableSchema.partial(), req.body);
    const updated = await prisma.table.update({ where: { id: table.id }, data: input });
    res.json({ table: publicTable(updated) });
  }),
);

ownerRouter.delete(
  "/tables/:id",
  asyncHandler(async (req, res) => {
    const table = await prisma.table.findFirst({
      where: { id: req.params.id, event: { club: { ownerId: req.auth!.id } } },
    });
    if (!table) throw new HttpError(404, "No encontramos esa mesa");
    if (table.status !== "AVAILABLE") {
      throw new HttpError(409, "Esa mesa ya tiene una reserva y no se puede borrar");
    }
    await prisma.table.delete({ where: { id: table.id } });
    res.status(204).send();
  }),
);
