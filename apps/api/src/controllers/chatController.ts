import type { Request, Response } from "express";
import { z } from "zod";
import { forbidden, notFound, paramId, parse } from "../lib/http.js";
import { prisma } from "../lib/prisma.js";
import { peerUserSelect } from "../lib/serializers.js";
import { authUser } from "../middlewares/auth.js";
import { notifyMany } from "../services/notificationService.js";
import { chatMessageSchema } from "../utils/validators.js";

/** Participantes del chat de mesa: anfitrión + invitados aceptados o confirmados. */
async function assertChatParticipant(reservationId: string, userId: string) {
  const reservation = await prisma.reservation.findUnique({
    where: { id: reservationId },
    select: {
      id: true,
      userId: true,
      status: true,
      event: { select: { name: true } },
      guests: { where: { status: { in: ["ACCEPTED_PENDING_PAYMENT", "CONFIRMED"] } }, select: { userId: true } },
    },
  });
  if (!reservation) throw notFound("Reserva no encontrada");
  const participants = [reservation.userId, ...reservation.guests.map((g) => g.userId)];
  if (!participants.includes(userId)) throw forbidden("Solo los integrantes de la mesa pueden ver el chat");
  return { reservation, participants };
}

export async function listMessages(req: Request, res: Response) {
  const id = paramId(req);
  const user = authUser(req);
  await assertChatParticipant(id, user.id);
  const { after } = parse(z.object({ after: z.coerce.date().optional() }), req.query);
  const messages = await prisma.chatMessage.findMany({
    where: { reservationId: id, ...(after ? { createdAt: { gt: after } } : {}) },
    orderBy: { createdAt: "asc" },
    take: 200,
    select: { id: true, content: true, createdAt: true, sender: { select: peerUserSelect } },
  });
  res.json({ messages: messages.map((m) => ({ ...m, isMine: m.sender.id === user.id })) });
}

export async function postMessage(req: Request, res: Response) {
  const id = paramId(req);
  const user = authUser(req);
  const { reservation, participants } = await assertChatParticipant(id, user.id);
  if (["CANCELLED", "EXPIRED"].includes(reservation.status)) throw forbidden("La mesa ya no está activa");
  const { content } = parse(chatMessageSchema, req.body);
  const message = await prisma.chatMessage.create({
    data: { reservationId: id, senderId: user.id, content },
    select: { id: true, content: true, createdAt: true, sender: { select: peerUserSelect } },
  });
  await notifyMany(
    participants
      .filter((p) => p !== user.id)
      .map((userId) => ({
        userId,
        title: `Mensaje en la mesa · ${reservation.event.name}`,
        message: `${user.fullName}: ${content.slice(0, 120)}`,
        linkUrl: `/reservas/${id}/chat`,
      })),
  );
  res.status(201).json({ message: { ...message, isMine: true } });
}
