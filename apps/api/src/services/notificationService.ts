import { prisma, type Tx } from "../lib/prisma.js";

export type NotificationInput = {
  userId: string;
  title: string;
  message: string;
  linkUrl?: string | null;
};

export async function notify(input: NotificationInput, db: Tx | typeof prisma = prisma) {
  return db.notification.create({
    data: {
      userId: input.userId,
      title: input.title,
      message: input.message,
      linkUrl: input.linkUrl ?? null,
    },
  });
}

export async function notifyMany(inputs: NotificationInput[], db: Tx | typeof prisma = prisma) {
  if (!inputs.length) return;
  await db.notification.createMany({
    data: inputs.map((n) => ({ userId: n.userId, title: n.title, message: n.message, linkUrl: n.linkUrl ?? null })),
  });
}
