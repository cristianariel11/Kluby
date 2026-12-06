import type { Request, Response } from "express";
import { z } from "zod";
import type { Prisma } from "../generated/prisma/client.js";
import { badRequest, conflict, notFound, paramId, parse } from "../lib/http.js";
import { prisma } from "../lib/prisma.js";
import { assertClubManager, assertClubStaff, authUser, getClubAccess } from "../middlewares/auth.js";
import { notify } from "../services/notificationService.js";
import { generateCode } from "../utils/crypto.js";
import { eventEndsAt, eventStartsAt } from "../utils/time.js";
import {
  joinTeamSchema,
  publiInviteCreateSchema,
  publiInviteListQuery,
  redeemEventSchema,
  teamInviteCreateSchema,
  teamInviteListQuery,
} from "../utils/validators.js";

async function uniqueInviteCode(prefix: string, exists: (code: string) => Promise<boolean>) {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const code = `${prefix}-${generateCode(6)}`;
    if (!(await exists(code))) return code;
  }
  throw new Error("No se pudo generar un código único");
}

// ───────────── Equipo del boliche (Staff / Puerta) ─────────────

export async function createTeamInvite(req: Request, res: Response) {
  const user = authUser(req);
  const input = parse(teamInviteCreateSchema, req.body);
  await assertClubManager(user, input.clubId);
  const code = await uniqueInviteCode(input.role === "PUERTA" ? "PTA" : "STF", async (c) =>
    Boolean(await prisma.clubJoinInvite.findUnique({ where: { code: c }, select: { id: true } })),
  );
  const invite = await prisma.clubJoinInvite.create({
    data: { clubId: input.clubId, createdById: user.id, code, role: input.role, maxUses: input.maxUses },
  });
  res.status(201).json({ invite, shareUrl: `/login.html?invitacion=${invite.code}` });
}

export async function listTeamInvites(req: Request, res: Response) {
  const { clubId } = parse(teamInviteListQuery, req.query);
  await assertClubManager(authUser(req), clubId);
  const invites = await prisma.clubJoinInvite.findMany({ where: { clubId }, orderBy: { code: "asc" } });
  res.json({ invites });
}

export async function deactivateTeamInvite(req: Request, res: Response) {
  const id = paramId(req);
  const invite = await prisma.clubJoinInvite.findUnique({ where: { id } });
  if (!invite) throw notFound("Invitación no encontrada");
  await assertClubManager(authUser(req), invite.clubId);
  res.json({ invite: await prisma.clubJoinInvite.update({ where: { id }, data: { isActive: false } }) });
}

/** Un usuario se suma al equipo de un boliche con un código. */
export async function joinTeam(req: Request, res: Response) {
  const user = authUser(req);
  const { code } = parse(joinTeamSchema, req.body);

  const result = await prisma.$transaction(async (tx) => {
    const invite = await tx.clubJoinInvite.findUnique({ where: { code: code.toUpperCase() }, include: { club: true } });
    if (!invite || !invite.isActive || !invite.club.isActive) throw notFound("El código de equipo no es válido");
    if (invite.club.ownerId === user.id) throw badRequest("Ya sos el dueño de este boliche");
    // Incremento condicionado: evita superar maxUses con canjes simultáneos.
    const used = await tx.clubJoinInvite.updateMany({
      where: { id: invite.id, isActive: true, useCount: { lt: invite.maxUses } },
      data: { useCount: { increment: 1 } },
    });
    if (!used.count) throw conflict("El código ya alcanzó su límite de usos");

    const member = await tx.clubMember.upsert({
      where: { clubId_userId: { clubId: invite.clubId, userId: user.id } },
      create: { clubId: invite.clubId, userId: user.id, role: invite.role },
      update: { role: invite.role, isActive: true },
    });
    // Un cliente pasa a tener el rol de personal; dueños y super admins conservan el suyo.
    if (user.role === "CLIENT" || user.role === "STAFF" || user.role === "PUERTA") {
      await tx.user.update({ where: { id: user.id }, data: { role: invite.role } });
    }
    return { member, club: invite.club };
  });

  await notify({
    userId: result.club.ownerId,
    title: "Nuevo integrante en tu equipo",
    message: `${user.fullName} se sumó a ${result.club.name} como ${result.member.role}.`,
    linkUrl: `/panel/boliches/${result.club.id}/equipo`,
  });
  res.status(201).json({
    member: result.member,
    role: result.member.role,
    club: { id: result.club.id, name: result.club.name, logoUrl: result.club.logoUrl },
  });
}

// ───────────── Invitaciones de RRPP (Publi) a eventos ─────────────

export async function createPubliInvite(req: Request, res: Response) {
  const user = authUser(req);
  // Admite POST /api/invites/publi-invites {eventId} y POST /api/events/:id/publi-invites.
  const { eventId } = req.params.id ? { eventId: paramId(req) } : parse(publiInviteCreateSchema, req.body);
  const event = await prisma.eventNight.findUnique({ where: { id: eventId } });
  if (!event) throw notFound("Evento no encontrado");
  await assertClubStaff(user, event.clubId, ["STAFF"]);
  if (eventEndsAt(event) <= new Date()) throw badRequest("El evento ya terminó");
  const code = await uniqueInviteCode("VIP", async (c) =>
    Boolean(await prisma.eventInvite.findUnique({ where: { code: c }, select: { id: true } })),
  );
  const invite = await prisma.eventInvite.create({ data: { eventId, createdById: user.id, code } });
  res.status(201).json({ invite, shareUrl: `/login.html?invitacion=${invite.code}` });
}

/** Un STAFF ve sus propios códigos; el dueño ve todos los del boliche. */
export async function listPubliInvites(req: Request, res: Response) {
  const user = authUser(req);
  const query = parse(publiInviteListQuery, req.params.id ? { ...req.query, eventId: req.params.id } : req.query);
  let clubId = query.clubId;
  if (query.eventId) {
    const event = await prisma.eventNight.findUnique({ where: { id: query.eventId }, select: { clubId: true } });
    if (!event) throw notFound("Evento no encontrado");
    clubId = event.clubId;
  }
  if (!clubId) throw badRequest("Indicá eventId o clubId");
  const access = await assertClubStaff(user, clubId, ["STAFF"]);
  const where: Prisma.EventInviteWhereInput = {
    event: { clubId },
    eventId: query.eventId,
    ...(access.isOwner || access.isSuperAdmin ? {} : { createdById: user.id }),
  };
  const invites = await prisma.eventInvite.findMany({
    where,
    orderBy: { event: { date: "desc" } },
    include: {
      event: { select: { id: true, name: true, date: true, startTime: true, endTime: true, club: { select: { id: true, name: true } } } },
      createdBy: { select: { id: true, fullName: true } },
      _count: { select: { guests: true } },
    },
  });
  res.json({
    invites: invites.map(({ _count, ...i }) => ({
      ...i,
      redemptions: _count.guests,
      shareUrl: `/login.html?invitacion=${i.code}`,
      eventEnded: eventEndsAt(i.event) <= new Date(),
    })),
  });
}

async function setPubliInviteActive(req: Request, isActive: boolean) {
  const id = paramId(req);
  const user = authUser(req);
  const invite = await prisma.eventInvite.findUnique({ where: { id }, include: { event: { select: { clubId: true } } } });
  if (!invite) throw notFound("Invitación no encontrada");
  const access = await getClubAccess(user, invite.event.clubId);
  if (!access.isOwner && !access.isSuperAdmin && invite.createdById !== user.id) throw notFound("Invitación no encontrada");
  return prisma.eventInvite.update({ where: { id }, data: { isActive } });
}

export async function deactivatePubliInvite(req: Request, res: Response) {
  res.json({ invite: await setPubliInviteActive(req, false) });
}

/** Switch de activación: PATCH /api/invites/publi-invites/:id { isActive }. */
export async function togglePubliInvite(req: Request, res: Response) {
  const { isActive } = parse(z.object({ isActive: z.boolean() }), req.body);
  res.json({ invite: await setPubliInviteActive(req, isActive) });
}

/** Un cliente canjea un código de RRPP: queda anotado en la lista del evento. */
export async function redeemEventInvite(req: Request, res: Response) {
  const user = authUser(req);
  const { code } = parse(redeemEventSchema, req.body);
  const invite = await prisma.eventInvite.findUnique({
    where: { code: code.toUpperCase() },
    include: { event: { include: { club: { select: { id: true, name: true, address: true, isActive: true } } } } },
  });
  if (!invite || !invite.isActive || !invite.event.isPublished || !invite.event.club.isActive) {
    throw notFound("El código de invitación no es válido");
  }
  if (eventEndsAt(invite.event) <= new Date()) throw badRequest("El evento ya terminó");
  const existing = await prisma.eventInviteGuest.findUnique({ where: { inviteId_userId: { inviteId: invite.id, userId: user.id } } });
  if (existing) throw conflict("Ya canjeaste esta invitación");

  const redemption = await prisma.eventInviteGuest.create({ data: { inviteId: invite.id, userId: user.id } });
  await notify({
    userId: user.id,
    title: "¡Estás en la lista!",
    message: `Quedaste anotado para ${invite.event.name} en ${invite.event.club.name}.`,
    linkUrl: `/eventos/${invite.eventId}`,
  });
  res.status(201).json({
    redemption,
    event: {
      id: invite.event.id,
      name: invite.event.name,
      date: invite.event.date,
      startsAt: eventStartsAt(invite.event),
      club: invite.event.club,
    },
  });
}
