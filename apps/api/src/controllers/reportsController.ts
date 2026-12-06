import type { Request, Response } from "express";
import { z } from "zod";
import type { Prisma } from "../generated/prisma/client.js";
import { badRequest, notFound, paramId, parse } from "../lib/http.js";
import { prisma } from "../lib/prisma.js";
import { staffUserSelect } from "../lib/serializers.js";
import { dec, round2 } from "../utils/money.js";
import { arMidnight } from "../utils/time.js";
import { summarizePayments } from "./clubsController.js";

// Todos estos endpoints pasan antes por assertClubHasStatsAccess (Plan Premium).

const SUCCESS_STATUSES = ["CONFIRMED", "CHECKED_IN", "COMPLETED", "NO_SHOW"] as const;

const rangeQuery = z.object({
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}/).optional(),
});

function resolveRange(query: unknown) {
  const { from, to } = parse(rangeQuery, query);
  const end = to ? new Date(arMidnight(to).getTime() + 86_400_000) : new Date(Date.now() + 365 * 86_400_000);
  const start = from ? arMidnight(from) : new Date(Date.now() - 365 * 86_400_000);
  return { start, end };
}

export async function overview(req: Request, res: Response) {
  const clubId = paramId(req);
  const { start, end } = resolveRange(req.query);

  const [payments, byStatus, loyalty, events, guestsConfirmed] = await Promise.all([
    prisma.payment.findMany({
      where: { reservation: { clubId }, createdAt: { gte: start, lt: end } },
      select: { type: true, status: true, amount: true, commissionAmount: true, netToClub: true, createdAt: true },
    }),
    prisma.reservation.groupBy({
      by: ["status"],
      where: { clubId, event: { date: { gte: start, lt: end } } },
      _count: { _all: true },
    }),
    prisma.loyaltyTransaction.groupBy({
      by: ["type"],
      where: { clubId, createdAt: { gte: start, lt: end } },
      _sum: { points: true },
    }),
    prisma.eventNight.findMany({
      where: { clubId, date: { gte: start, lt: end } },
      select: { id: true, _count: { select: { tables: true } } },
    }),
    prisma.reservationGuest.count({
      where: { status: "CONFIRMED", reservation: { clubId, event: { date: { gte: start, lt: end } } } },
    }),
  ]);

  const statusCounts = Object.fromEntries(byStatus.map((s) => [s.status, s._count._all]));
  const successful = SUCCESS_STATUSES.reduce((acc, s) => acc + (statusCounts[s] ?? 0), 0);
  const totalTables = events.reduce((acc, e) => acc + e._count.tables, 0);
  const totals = summarizePayments(payments);

  res.json({
    period: { from: start, to: end },
    revenue: totals,
    reservations: {
      byStatus: statusCounts,
      successful,
      noShowRate: successful ? Math.round(((statusCounts.NO_SHOW ?? 0) / successful) * 1000) / 10 : 0,
      averageTicket: successful ? Math.round(totals.grossAfterRefunds / successful) : 0,
    },
    occupancy: {
      events: events.length,
      tablesOffered: totalTables,
      tablesSold: successful,
      percent: totalTables ? Math.round((successful / totalTables) * 1000) / 10 : 0,
    },
    openTableGuests: guestsConfirmed,
    loyalty: {
      earned: loyalty.find((l) => l.type === "EARNED")?._sum.points ?? 0,
      redeemed: loyalty.find((l) => l.type === "REDEEMED")?._sum.points ?? 0,
    },
  });
}

export async function salesByMonth(req: Request, res: Response) {
  const clubId = paramId(req);
  const { year } = parse(z.object({ year: z.coerce.number().int().min(2020).max(2100).default(new Date().getFullYear()) }), req.query);
  const start = arMidnight(`${year}-01-01`);
  const end = arMidnight(`${year + 1}-01-01`);
  const rows = await prisma.payment.findMany({
    where: { reservation: { clubId }, createdAt: { gte: start, lt: end } },
    select: { type: true, status: true, amount: true, commissionAmount: true, netToClub: true, createdAt: true },
  });
  const months = Array.from({ length: 12 }, (_, i) => {
    const mStart = arMidnight(`${year}-${String(i + 1).padStart(2, "0")}-01`);
    const mEnd = i === 11 ? end : arMidnight(`${year}-${String(i + 2).padStart(2, "0")}-01`);
    const totals = summarizePayments(rows.filter((r) => r.createdAt >= mStart && r.createdAt < mEnd));
    return { month: i + 1, gross: totals.gross, refunds: totals.refunds, commission: totals.commission, net: totals.net, payments: totals.payments };
  });
  res.json({ year, months });
}

/** Métricas por evento (ocupación, facturación, invitados) para los eventos que cumplan `where`. */
async function eventMetrics(where: Prisma.EventNightWhereInput) {
  const events = await prisma.eventNight.findMany({
    where,
    orderBy: { date: "asc" },
    select: {
      id: true,
      name: true,
      date: true,
      genre: true,
      _count: { select: { tables: true } },
      reservations: {
        select: {
          status: true,
          mode: true,
          totalAmount: true,
          payments: { select: { type: true, status: true, amount: true, commissionAmount: true, netToClub: true, createdAt: true } },
          _count: { select: { guests: { where: { status: "CONFIRMED" } } } },
        },
      },
    },
  });

  return events.map((event) => {
    const sold = event.reservations.filter((r) => (SUCCESS_STATUSES as readonly string[]).includes(r.status));
    const totals = summarizePayments(event.reservations.flatMap((r) => r.payments));
    return {
      eventId: event.id,
      name: event.name,
      date: event.date,
      genre: event.genre,
      tablesOffered: event._count.tables,
      tablesSold: sold.length,
      occupancyPercent: event._count.tables ? Math.round((sold.length / event._count.tables) * 1000) / 10 : 0,
      openTables: sold.filter((r) => r.mode === "OPEN_TABLE").length,
      guests: event.reservations.reduce((acc, r) => acc + r._count.guests, 0),
      noShows: event.reservations.filter((r) => r.status === "NO_SHOW").length,
      cancelled: event.reservations.filter((r) => r.status === "CANCELLED").length,
      bookedValue: round2(sold.reduce((acc, r) => acc.add(r.totalAmount), dec(0))).toNumber(),
      averageTicket: sold.length ? Math.round(totals.grossAfterRefunds / sold.length) : 0,
      ...totals,
    };
  });
}

/** Comparativa por evento: ocupación, facturación e invitados. */
export async function eventsComparison(req: Request, res: Response) {
  const clubId = paramId(req);
  const { start, end } = resolveRange(req.query);
  res.json({ events: await eventMetrics({ clubId, date: { gte: start, lt: end } }) });
}

/**
 * Tablero BI: KPIs del período, ventas por evento y por día, ocupación por piso.
 * GET /api/clubs/:id/reports/stats?from=&to=
 */
export async function stats(req: Request, res: Response) {
  const clubId = paramId(req);
  const { start, end } = resolveRange(req.query);
  const [byEvent, tables, guestsConfirmed] = await Promise.all([
    eventMetrics({ clubId, date: { gte: start, lt: end } }),
    prisma.clubTable.findMany({
      where: { event: { clubId, date: { gte: start, lt: end } } },
      select: {
        price: true,
        floor: { select: { floorIndex: true, name: true } },
        reservations: { where: { status: { in: [...SUCCESS_STATUSES] } }, select: { totalAmount: true } },
      },
    }),
    prisma.reservationGuest.count({ where: { status: "CONFIRMED", reservation: { clubId, event: { date: { gte: start, lt: end } } } } }),
  ]);

  const tablesOffered = byEvent.reduce((acc, e) => acc + e.tablesOffered, 0);
  const tablesSold = byEvent.reduce((acc, e) => acc + e.tablesSold, 0);
  const gross = byEvent.reduce((acc, e) => acc + e.gross, 0);
  const refunds = byEvent.reduce((acc, e) => acc + e.refunds, 0);
  const commission = byEvent.reduce((acc, e) => acc + e.commission, 0);
  const net = byEvent.reduce((acc, e) => acc + e.net, 0);
  const noShows = byEvent.reduce((acc, e) => acc + e.noShows, 0);

  // Ocupación por piso (por nombre e índice, porque los pisos se repiten entre eventos).
  const floors = new Map<string, { floor: string; floorIndex: number; offered: number; sold: number; revenue: number }>();
  for (const t of tables) {
    const key = t.floor ? `${t.floor.floorIndex}|${t.floor.name}` : "0|Sin piso";
    const row = floors.get(key) ?? { floor: t.floor?.name ?? "Sin piso", floorIndex: t.floor?.floorIndex ?? 0, offered: 0, sold: 0, revenue: 0 };
    row.offered += 1;
    row.sold += t.reservations.length;
    row.revenue += t.reservations.reduce((acc, r) => acc + r.totalAmount.toNumber(), 0);
    floors.set(key, row);
  }

  // Ventas por día de evento (fecha de la noche en Argentina).
  const byDay = new Map<string, { date: string; gross: number; tablesSold: number }>();
  for (const e of byEvent) {
    const key = new Date(e.date.getTime() - 3 * 3_600_000).toISOString().slice(0, 10);
    const row = byDay.get(key) ?? { date: key, gross: 0, tablesSold: 0 };
    row.gross += e.gross - e.refunds;
    row.tablesSold += e.tablesSold;
    byDay.set(key, row);
  }

  res.json({
    period: { from: start, to: end },
    kpis: {
      events: byEvent.length,
      tablesOffered,
      tablesSold,
      occupancyPercent: tablesOffered ? Math.round((tablesSold / tablesOffered) * 1000) / 10 : 0,
      averageTicket: tablesSold ? Math.round((gross - refunds) / tablesSold) : 0,
      gross: Math.round(gross * 100) / 100,
      refunds: Math.round(refunds * 100) / 100,
      revenue: Math.round((gross - refunds) * 100) / 100,
      commission: Math.round(commission * 100) / 100,
      net: Math.round(net * 100) / 100,
      noShowRate: tablesSold ? Math.round((noShows / tablesSold) * 1000) / 10 : 0,
      openTableGuests: guestsConfirmed,
    },
    salesByEvent: byEvent,
    salesByDay: [...byDay.values()].map((d) => ({ ...d, gross: Math.round(d.gross * 100) / 100 })),
    occupancyByFloor: [...floors.values()]
      .sort((a, b) => a.floorIndex - b.floorIndex)
      .map((f) => ({ ...f, revenue: Math.round(f.revenue * 100) / 100, occupancyPercent: f.offered ? Math.round((f.sold / f.offered) * 1000) / 10 : 0 })),
  });
}

/** Comparador lado a lado de dos eventos del boliche. GET /api/clubs/:id/reports/compare?eventA=&eventB= */
export async function compareEvents(req: Request, res: Response) {
  const clubId = paramId(req);
  const { eventA, eventB } = parse(z.object({ eventA: z.uuid("Evento A inválido"), eventB: z.uuid("Evento B inválido") }), req.query);
  if (eventA === eventB) throw badRequest("Elegí dos eventos distintos");
  const metrics = await eventMetrics({ clubId, id: { in: [eventA, eventB] } });
  const a = metrics.find((m) => m.eventId === eventA);
  const b = metrics.find((m) => m.eventId === eventB);
  if (!a || !b) throw notFound("Alguno de los eventos no pertenece a este boliche");
  res.json({ events: [a, b] });
}

/** Ocupación y facturación por etiqueta de mesa (las mesas se repiten entre eventos). */
export async function tablesPerformance(req: Request, res: Response) {
  const clubId = paramId(req);
  const { start, end } = resolveRange(req.query);
  const tables = await prisma.clubTable.findMany({
    where: { event: { clubId, date: { gte: start, lt: end } } },
    select: {
      label: true,
      capacity: true,
      price: true,
      floor: { select: { name: true } },
      reservations: { where: { status: { in: [...SUCCESS_STATUSES] } }, select: { totalAmount: true } },
    },
  });
  const byLabel = new Map<string, { label: string; floor: string | null; offered: number; sold: number; revenue: ReturnType<typeof dec>; avgPrice: ReturnType<typeof dec> }>();
  for (const t of tables) {
    const key = `${t.floor?.name ?? "-"}|${t.label}`;
    const row = byLabel.get(key) ?? { label: t.label, floor: t.floor?.name ?? null, offered: 0, sold: 0, revenue: dec(0), avgPrice: dec(0) };
    row.offered += 1;
    row.sold += t.reservations.length;
    row.revenue = row.revenue.add(t.reservations.reduce((acc, r) => acc.add(r.totalAmount), dec(0)));
    row.avgPrice = row.avgPrice.add(t.price);
    byLabel.set(key, row);
  }
  res.json({
    tables: [...byLabel.values()]
      .map((r) => ({
        label: r.label,
        floor: r.floor,
        timesOffered: r.offered,
        timesSold: r.sold,
        occupancyPercent: Math.round((r.sold / r.offered) * 1000) / 10,
        revenue: round2(r.revenue).toNumber(),
        averagePrice: round2(r.avgPrice.div(r.offered)).toNumber(),
      }))
      .sort((a, b) => b.revenue - a.revenue),
  });
}

/** Clientes frecuentes. Sin DNI ni fecha de nacimiento. */
export async function topCustomers(req: Request, res: Response) {
  const clubId = paramId(req);
  const { start, end } = resolveRange(req.query);
  const grouped = await prisma.reservation.groupBy({
    by: ["userId"],
    where: { clubId, status: { in: [...SUCCESS_STATUSES] }, event: { date: { gte: start, lt: end } } },
    _count: { _all: true },
    _sum: { totalAmount: true },
    orderBy: { _sum: { totalAmount: "desc" } },
    take: 20,
  });
  const users = await prisma.user.findMany({
    where: { id: { in: grouped.map((g) => g.userId) } },
    select: staffUserSelect,
  });
  const userMap = new Map(users.map((u) => [u.id, u]));
  res.json({
    customers: grouped.map((g) => ({
      user: userMap.get(g.userId) ?? null,
      reservations: g._count._all,
      totalBooked: round2(g._sum.totalAmount ?? 0).toNumber(),
    })),
  });
}

export async function topProducts(req: Request, res: Response) {
  const clubId = paramId(req);
  const { start, end } = resolveRange(req.query);
  const grouped = await prisma.orderItem.groupBy({
    by: ["productId"],
    where: {
      product: { clubId },
      order: { status: { in: ["PAID", "DELIVERED"] }, createdAt: { gte: start, lt: end } },
    },
    _sum: { quantity: true, subtotal: true },
    orderBy: { _sum: { subtotal: "desc" } },
    take: 20,
  });
  const products = await prisma.product.findMany({
    where: { id: { in: grouped.map((g) => g.productId) } },
    select: { id: true, name: true, category: true, price: true },
  });
  const map = new Map(products.map((p) => [p.id, p]));
  res.json({
    products: grouped.map((g) => ({
      product: map.get(g.productId) ?? null,
      quantity: g._sum.quantity ?? 0,
      revenue: round2(g._sum.subtotal ?? 0).toNumber(),
    })),
  });
}
