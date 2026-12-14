import type { Request, Response } from "express";
import { badRequest, conflict, forbidden, notFound, paramId, parse } from "../lib/http.js";
import { prisma } from "../lib/prisma.js";
import { authUser, getClubAccess } from "../middlewares/auth.js";
import { notify } from "../services/notificationService.js";
import { apiBaseUrl, executeProviderRefunds, planRefund, recordRefunds, startPayment } from "../services/paymentService.js";
import { dec, formatArs, round2 } from "../utils/money.js";
import { orderCreateSchema, orderPaySchema, orderStatusSchema } from "../utils/validators.js";

/** Rol del usuario respecto de la mesa: anfitrión, invitado confirmado o personal del boliche. */
async function resolveOrderAccess(req: Request, reservationId: string) {
  const user = authUser(req);
  const reservation = await prisma.reservation.findUnique({
    where: { id: reservationId },
    include: {
      club: { select: { id: true, plan: true } },
      event: { select: { name: true } },
      table: { select: { label: true } },
      guests: { where: { userId: user.id }, select: { id: true, status: true } },
    },
  });
  if (!reservation) throw notFound("Reserva no encontrada");
  const isHost = reservation.userId === user.id;
  const guest = reservation.guests.find((g) => g.status === "CONFIRMED") ?? null;
  let isStaff = false;
  if (!isHost && !guest) {
    const access = await getClubAccess(user, reservation.clubId);
    isStaff = access.isOwner || access.isSuperAdmin || access.memberRole === "STAFF";
    if (!isStaff && !access.memberRole) throw notFound("Reserva no encontrada");
    if (!isStaff) throw forbidden("Solo el personal de barra puede gestionar pedidos");
  }
  return { user, reservation, isHost, guest, isStaff };
}

const orderInclude = {
  items: { include: { product: { select: { id: true, name: true, category: true } } } },
} as const;

export async function listOrders(req: Request, res: Response) {
  const id = paramId(req);
  await resolveOrderAccess(req, id);
  const orders = await prisma.order.findMany({ where: { reservationId: id }, orderBy: { createdAt: "desc" }, include: orderInclude });
  res.json({ orders });
}

export async function createOrder(req: Request, res: Response) {
  const id = paramId(req);
  const { reservation, isHost, guest } = await resolveOrderAccess(req, id);
  if (!isHost && !guest) throw forbidden("Solo los integrantes de la mesa pueden hacer pedidos");
  if (!["CONFIRMED", "CHECKED_IN"].includes(reservation.status)) throw conflict("La mesa no está activa para pedir");

  const input = parse(orderCreateSchema, req.body);
  const productIds = [...new Set(input.items.map((i) => i.productId))];
  const products = await prisma.product.findMany({
    where: { id: { in: productIds }, clubId: reservation.clubId, OR: [{ eventId: null }, { eventId: reservation.eventId }] },
  });
  if (products.length !== productIds.length) throw badRequest("Algún producto no pertenece a la carta de este evento");
  const byId = new Map(products.map((p) => [p.id, p]));

  const order = await prisma.$transaction(async (tx) => {
    let total = dec(0);
    const items = [];
    for (const item of input.items) {
      const product = byId.get(item.productId)!;
      // Descuento atómico de stock: falla si no alcanza.
      const updated = await tx.product.updateMany({
        where: { id: product.id, stock: { gte: item.quantity } },
        data: { stock: { decrement: item.quantity } },
      });
      if (!updated.count) throw conflict(`No hay stock suficiente de ${product.name}`);
      const subtotal = round2(dec(product.price).mul(item.quantity));
      total = total.add(subtotal);
      items.push({ productId: product.id, quantity: item.quantity, unitPrice: product.price, subtotal });
    }
    return tx.order.create({
      data: { reservationId: id, type: input.type, status: "PENDING", total: round2(total), items: { create: items } },
      include: orderInclude,
    });
  });
  res.status(201).json({ order });
}

export async function payOrder(req: Request, res: Response) {
  const id = paramId(req);
  const orderId = paramId(req, "orderId");
  const { user, reservation, isHost, guest } = await resolveOrderAccess(req, id);
  if (!isHost && !guest) throw forbidden("Solo los integrantes de la mesa pueden pagar pedidos");
  const { provider } = parse(orderPaySchema, req.body ?? {});
  const order = await prisma.order.findFirst({ where: { id: orderId, reservationId: id } });
  if (!order) throw notFound("Pedido no encontrado");
  if (order.status !== "PENDING") throw conflict(`El pedido está ${order.status}`);

  const result = await startPayment({
    reservationId: id,
    guestId: guest?.id ?? null,
    orderId: order.id,
    type: "CONSUMPTION",
    amount: order.total,
    plan: reservation.club.plan,
    provider,
    title: `Kluby · Consumo mesa ${reservation.table.label} · ${reservation.event.name}`,
    payerEmail: user.email,
    returnPath: `/app.html?reserva=${id}`,
    apiBase: apiBaseUrl(req),
  });
  const fresh = await prisma.order.findUniqueOrThrow({ where: { id: order.id }, include: orderInclude });
  res.status(result.status === "APPROVED" ? 200 : 202).json({ status: result.status, payment: result.payment, checkoutUrl: result.checkoutUrl ?? null, order: fresh });
}

/** Barra: marcar entregado o cancelar (devuelve stock y, si estaba pago, reintegra el 100%). */
export async function updateOrderStatus(req: Request, res: Response) {
  const id = paramId(req);
  const orderId = paramId(req, "orderId");
  const { reservation, isStaff } = await resolveOrderAccess(req, id);
  if (!isStaff) throw forbidden("Solo el personal del boliche puede cambiar el estado de un pedido");
  const { status } = parse(orderStatusSchema, req.body);
  const order = await prisma.order.findFirst({ where: { id: orderId, reservationId: id }, include: { items: true } });
  if (!order) throw notFound("Pedido no encontrado");

  if (status === "DELIVERED") {
    if (order.status !== "PAID") throw conflict("Solo se entregan pedidos pagos");
    const updated = await prisma.order.update({ where: { id: orderId }, data: { status: "DELIVERED" }, include: orderInclude });
    res.json({ order: updated });
    return;
  }

  if (!["PENDING", "PAID"].includes(order.status)) throw conflict(`El pedido está ${order.status}`);
  const payments =
    order.status === "PAID"
      ? await prisma.payment.findMany({ where: { externalReference: `order:${orderId}`, status: "APPROVED", type: "CONSUMPTION" } })
      : [];
  const refunds = payments.map((p) => planRefund(p, 100));
  await executeProviderRefunds(refunds);
  const updated = await prisma.$transaction(async (tx) => {
    for (const item of order.items) {
      await tx.product.update({ where: { id: item.productId }, data: { stock: { increment: item.quantity } } });
    }
    await tx.payment.updateMany({ where: { externalReference: `order:${orderId}`, status: "PENDING" }, data: { status: "REJECTED" } });
    await recordRefunds(tx, refunds);
    return tx.order.update({ where: { id: orderId }, data: { status: "CANCELLED" }, include: orderInclude });
  });
  if (refunds.length) {
    await notify({
      userId: reservation.userId,
      title: "Pedido cancelado",
      message: `La barra canceló un pedido de tu mesa. Se reintegra ${formatArs(order.total)}.`,
      linkUrl: `/reservas/${id}/pedidos`,
    });
  }
  res.json({ order: updated });
}
