import type { Request, Response } from "express";
import { z } from "zod";
import { notFound, paramId, parse } from "../lib/http.js";
import { prisma } from "../lib/prisma.js";
import { authUser } from "../middlewares/auth.js";

export async function listNotifications(req: Request, res: Response) {
  const user = authUser(req);
  const { unreadOnly } = parse(z.object({ unreadOnly: z.enum(["true", "false"]).optional() }), req.query);
  const [notifications, unread] = await Promise.all([
    prisma.notification.findMany({
      where: { userId: user.id, ...(unreadOnly === "true" ? { isRead: false } : {}) },
      orderBy: { createdAt: "desc" },
      take: 50,
    }),
    prisma.notification.count({ where: { userId: user.id, isRead: false } }),
  ]);
  res.json({ notifications, unread });
}

export async function markNotificationRead(req: Request, res: Response) {
  const id = paramId(req);
  const user = authUser(req);
  const result = await prisma.notification.updateMany({ where: { id, userId: user.id }, data: { isRead: true } });
  if (!result.count) throw notFound("Notificación no encontrada");
  res.json({ ok: true });
}

export async function markAllNotificationsRead(req: Request, res: Response) {
  const user = authUser(req);
  const result = await prisma.notification.updateMany({ where: { userId: user.id, isRead: false }, data: { isRead: true } });
  res.json({ ok: true, updated: result.count });
}
