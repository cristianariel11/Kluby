import { Router } from "express";
import { asyncHandler, HttpError } from "../lib/http";
import { prisma } from "../lib/prisma";
import { publicClub, publicEvent } from "../lib/present";

export const publicRouter = Router();

publicRouter.get(
  "/clubs",
  asyncHandler(async (_req, res) => {
    const clubs = await prisma.club.findMany({
      where: { events: { some: { status: "PUBLISHED" } } },
      orderBy: { name: "asc" },
      include: {
        events: {
          where: { status: "PUBLISHED" },
          orderBy: [{ date: "asc" }, { startTime: "asc" }],
        },
      },
    });
    res.json({ clubs: clubs.map(publicClub) });
  }),
);

publicRouter.get(
  "/clubs/:slug",
  asyncHandler(async (req, res) => {
    const club = await prisma.club.findUnique({
      where: { slug: req.params.slug },
      include: {
        events: {
          where: { status: "PUBLISHED" },
          orderBy: [{ date: "asc" }, { startTime: "asc" }],
        },
      },
    });
    if (!club) throw new HttpError(404, "No encontramos ese boliche");
    res.json({ club: publicClub(club) });
  }),
);

publicRouter.get(
  "/events/:id",
  asyncHandler(async (req, res) => {
    const event = await prisma.event.findFirst({
      where: { id: req.params.id, status: "PUBLISHED" },
      include: {
        club: true,
        tables: { orderBy: [{ zone: "asc" }, { name: "asc" }] },
      },
    });
    if (!event) throw new HttpError(404, "Esa fecha no está publicada");
    res.json({ event: publicEvent(event) });
  }),
);
