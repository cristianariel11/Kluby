import type { Request, Response } from "express";
import type { Prisma } from "../generated/prisma/client.js";
import { badRequest, conflict, forbidden, notFound, paramId, parse } from "../lib/http.js";
import { prisma } from "../lib/prisma.js";
import { staffUserSelect } from "../lib/serializers.js";
import { assertClubManager, authUser } from "../middlewares/auth.js";
import { COMMISSION_RATES } from "../services/commissionService.js";
import { notify } from "../services/notificationService.js";
import { hashPassword } from "../utils/crypto.js";
import { dec, round2 } from "../utils/money.js";
import { DEFAULT_REFUND_POLICY, normalizeRefundPolicy } from "../utils/refundPolicy.js";
import { arMidnight } from "../utils/time.js";
import { billingQuery, clubCreateSchema, clubListQuery, clubUpdateSchema, memberUpdateSchema, upgradePlanSchema } from "../utils/validators.js";

const publicClubSelect = {
  id: true,
  name: true,
  description: true,
  contact: true,
  zone: true,
  address: true,
  logoUrl: true,
  plan: true,
  pointValue: true,
  refundPolicy: true,
  createdAt: true,
} as const;

export async function listClubs(req: Request, res: Response) {
  const query = parse(clubListQuery, req.query);
  const clubs = await prisma.club.findMany({
    where: {
      isActive: true,
      zone: query.zone,
      ...(query.q ? { name: { contains: query.q, mode: "insensitive" as const } } : {}),
    },
    select: {
      ...publicClubSelect,
      _count: { select: { events: { where: { isPublished: true, date: { gte: arMidnight(new Date()) } } } } },
    },
    orderBy: { name: "asc" },
  });
  res.json({
    clubs: clubs.map(({ _count, ...club }) => ({ ...club, upcomingEvents: _count.events })),
  });
}

export async function getClub(req: Request, res: Response) {
  const id = paramId(req);
  const club = await prisma.club.findUnique({
    where: { id },
    select: {
      ...publicClubSelect,
      isActive: true,
      ownerId: true,
      events: {
        where: { isPublished: true, date: { gte: arMidnight(new Date()) } },
        orderBy: { date: "asc" },
        select: { id: true, name: true, date: true, startTime: true, endTime: true, genre: true, flyerImageUrl: true },
      },
    },
  });
  if (!club) throw notFound("Boliche no encontrado");
  const user = req.user;
  const canSeeInactive = user && (user.role === "SUPER_ADMIN" || user.id === club.ownerId);
  if (!club.isActive && !canSeeInactive) throw notFound("Boliche no encontrado");
  const { ownerId: _ownerId, ...rest } = club;
  res.json({ club: rest });
}

/** Boliches que administra el usuario (como dueño o como personal). */
export async function myClubs(req: Request, res: Response) {
  const user = authUser(req);
  const where: Prisma.ClubWhereInput =
    user.role === "SUPER_ADMIN"
      ? {}
      : { OR: [{ ownerId: user.id }, { members: { some: { userId: user.id, isActive: true } } }] };
  const clubs = await prisma.club.findMany({
    where,
    select: {
      ...publicClubSelect,
      isActive: true,
      ownerId: true,
      members: { where: { userId: user.id }, select: { role: true, isActive: true } },
      owner: { select: { id: true, fullName: true, email: true } },
    },
    orderBy: { createdAt: "asc" },
  });
  res.json({
    clubs: clubs.map(({ members, ownerId, owner, ...club }) => ({
      ...club,
      // El super admin ve de quién es cada boliche; el resto, solo los propios.
      owner: user.role === "SUPER_ADMIN" ? owner : undefined,
      myRole: ownerId === user.id ? "OWNER" : user.role === "SUPER_ADMIN" ? "SUPER_ADMIN" : (members[0]?.role ?? null),
    })),
  });
}

export async function createClub(req: Request, res: Response) {
  const user = authUser(req);
  const input = parse(clubCreateSchema, req.body);
  if (input.newOwner) {
    if (user.role !== "SUPER_ADMIN") throw forbidden("Solo un super admin puede crear la cuenta de otro dueño");
    if (input.ownerId) throw badRequest("Elegí un dueño existente o creá uno nuevo, no las dos cosas");
    if (await prisma.user.findUnique({ where: { email: input.newOwner.email } })) {
      throw conflict("Ese email ya tiene una cuenta: elegilo en la lista de dueños");
    }
  }
  let ownerId = user.id;
  if (input.ownerId && input.ownerId !== user.id) {
    if (user.role !== "SUPER_ADMIN") throw forbidden("Solo un super admin puede asignar otro dueño");
    const owner = await prisma.user.findUnique({ where: { id: input.ownerId } });
    if (!owner) throw badRequest("El dueño indicado no existe");
    ownerId = owner.id;
  }
  const passwordHash = input.newOwner ? await hashPassword(input.newOwner.password) : null;

  // Dueño nuevo y boliche se crean juntos: si algo falla no queda una cuenta suelta.
  const { club, createdOwner } = await prisma.$transaction(async (tx) => {
    const plan = user.role === "SUPER_ADMIN" ? (input.plan ?? "BASIC") : undefined;
    const createdOwner =
      input.newOwner && passwordHash
        ? await tx.user.create({
            data: {
              email: input.newOwner.email,
              passwordHash,
              fullName: input.newOwner.fullName,
              phone: input.newOwner.phone,
              role: "CLUB_ADMIN",
              signupClubPlan: plan ?? "BASIC",
            },
            select: { id: true, email: true, fullName: true },
          })
        : null;
    const owner = await tx.user.findUniqueOrThrow({ where: { id: createdOwner?.id ?? ownerId } });
    const club = await tx.club.create({
      data: {
        ownerId: owner.id,
        name: input.name,
        description: input.description,
        contact: input.contact,
        zone: input.zone,
        address: input.address,
        logoUrl: input.logoUrl ?? null,
        plan: plan ?? owner.signupClubPlan ?? "BASIC",
        pointValue: input.pointValue ?? 1,
        refundPolicy: input.refundPolicy ?? DEFAULT_REFUND_POLICY,
      },
    });
    if (owner.role === "CLIENT") await tx.user.update({ where: { id: owner.id }, data: { role: "CLUB_ADMIN" } });
    return { club, createdOwner };
  });
  res.status(201).json({ club, owner: createdOwner });
}

export async function updateClub(req: Request, res: Response) {
  const id = paramId(req);
  await assertClubManager(authUser(req), id);
  const input = parse(clubUpdateSchema, req.body);
  const club = await prisma.club.update({
    where: { id },
    data: {
      ...input,
      refundPolicy: input.refundPolicy ? normalizeRefundPolicy(input.refundPolicy) : undefined,
    },
  });
  res.json({ club });
}

/** Baja lógica: se conserva el historial de reservas y pagos. */
export async function deleteClub(req: Request, res: Response) {
  const id = paramId(req);
  await assertClubManager(authUser(req), id);
  const active = await prisma.reservation.count({
    where: {
      clubId: id,
      OR: [{ status: { in: ["CONFIRMED", "CHECKED_IN"] } }, { status: "PENDING_PAYMENT", expiresAt: { gt: new Date() } }],
    },
  });
  if (active) throw badRequest(`El boliche tiene ${active} reservas activas; cancelalas antes de darlo de baja`);
  await prisma.club.update({ where: { id }, data: { isActive: false } });
  res.json({ ok: true, message: "Boliche dado de baja" });
}

export async function upgradePlan(req: Request, res: Response) {
  const id = paramId(req);
  const user = authUser(req);
  const access = await assertClubManager(user, id);
  const { plan } = parse(upgradePlanSchema, req.body ?? {});
  if (access.club.plan === plan) {
    res.json({ club: access.club, message: `El boliche ya está en el plan ${plan}` });
    return;
  }
  const club = await prisma.club.update({ where: { id }, data: { plan } });
  await notify({
    userId: club.ownerId,
    title: plan === "PREMIUM" ? "¡Bienvenido a Kluby Premium!" : "Cambio de plan",
    message:
      plan === "PREMIUM"
        ? `${club.name} ya tiene reportes avanzados y comisión del ${COMMISSION_RATES.PREMIUM * 100}%.`
        : `${club.name} pasó al plan Básico (comisión del ${COMMISSION_RATES.BASIC * 100}%).`,
    linkUrl: `/panel/boliches/${club.id}`,
  });
  res.json({ club, commissionPercent: COMMISSION_RATES[plan] * 100 });
}

type BillingRow = { type: string; status: string; amount: Prisma.Decimal; commissionAmount: Prisma.Decimal; netToClub: Prisma.Decimal; createdAt: Date };

/** Bruto, comisión y neto. Los reintegros (type REFUND) restan. */
export function summarizePayments(rows: BillingRow[]) {
  let gross = dec(0);
  let refunds = dec(0);
  let commission = dec(0);
  let net = dec(0);
  let count = 0;
  const byType: Record<string, number> = {};
  for (const row of rows) {
    if (row.type === "REFUND") {
      if (row.status !== "APPROVED") continue;
      refunds = refunds.add(row.amount);
      commission = commission.sub(row.commissionAmount);
      net = net.sub(row.netToClub);
      continue;
    }
    if (row.status !== "APPROVED" && row.status !== "REFUNDED") continue;
    count += 1;
    gross = gross.add(row.amount);
    commission = commission.add(row.commissionAmount);
    net = net.add(row.netToClub);
    byType[row.type] = round2(dec(byType[row.type] ?? 0).add(row.amount)).toNumber();
  }
  return {
    payments: count,
    gross: round2(gross).toNumber(),
    refunds: round2(refunds).toNumber(),
    grossAfterRefunds: round2(gross.sub(refunds)).toNumber(),
    commission: round2(commission).toNumber(),
    net: round2(net).toNumber(),
    byType,
  };
}

/** Rango [inicio, fin) en hora de Argentina. */
function monthRange(year: number, month: number) {
  const start = arMidnight(`${year}-${String(month).padStart(2, "0")}-01`);
  const nextYear = month === 12 ? year + 1 : year;
  const nextMonth = month === 12 ? 1 : month + 1;
  const end = arMidnight(`${nextYear}-${String(nextMonth).padStart(2, "0")}-01`);
  return { start, end };
}

export async function billing(req: Request, res: Response) {
  const id = paramId(req);
  const access = await assertClubManager(authUser(req), id);
  const { year, month } = parse(billingQuery, req.query);
  const range = month ? monthRange(year, month) : { start: monthRange(year, 1).start, end: monthRange(year, 12).end };

  const rows = await prisma.payment.findMany({
    where: { reservation: { clubId: id }, createdAt: { gte: range.start, lt: range.end } },
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      type: true,
      status: true,
      amount: true,
      commissionAmount: true,
      netToClub: true,
      provider: true,
      guestId: true,
      createdAt: true,
      reservation: { select: { id: true, code: true, mode: true, event: { select: { name: true, date: true } }, table: { select: { label: true } } } },
    },
  });

  const base = {
    clubId: id,
    clubName: access.club.name,
    plan: access.club.plan,
    commissionPercent: COMMISSION_RATES[access.club.plan] * 100,
    year,
  };

  if (month) {
    // Detalle del mes: solo movimientos que impactan en la liquidación (aprobados, reintegrados y reintegros).
    const transactions = rows
      .filter((p) => p.status === "APPROVED" || p.status === "REFUNDED")
      .map((p) => ({
        id: p.id,
        createdAt: p.createdAt,
        type: p.type,
        status: p.status,
        provider: p.provider,
        payer: p.guestId ? "GUEST" : "HOST",
        amount: p.amount,
        commissionAmount: p.commissionAmount,
        netToClub: p.netToClub,
        reservationCode: p.reservation.code,
        reservationMode: p.reservation.mode,
        eventName: p.reservation.event.name,
        eventDate: p.reservation.event.date,
        tableLabel: p.reservation.table.label,
      }));
    res.json({ ...base, month, period: { from: range.start, to: range.end }, totals: summarizePayments(rows), transactions });
    return;
  }
  const months = Array.from({ length: 12 }, (_, i) => {
    const { start, end } = monthRange(year, i + 1);
    return { month: i + 1, ...summarizePayments(rows.filter((r) => r.createdAt >= start && r.createdAt < end)) };
  });
  res.json({ ...base, period: { from: range.start, to: range.end }, totals: summarizePayments(rows), months });
}

export async function listMembers(req: Request, res: Response) {
  const id = paramId(req);
  await assertClubManager(authUser(req), id);
  const members = await prisma.clubMember.findMany({
    where: { clubId: id },
    select: { id: true, role: true, isActive: true, user: { select: { ...staffUserSelect, email: true } } },
    orderBy: { role: "asc" },
  });
  res.json({ members });
}

export async function updateMember(req: Request, res: Response) {
  const id = paramId(req);
  const memberId = paramId(req, "memberId");
  await assertClubManager(authUser(req), id);
  const input = parse(memberUpdateSchema, req.body);
  const member = await prisma.clubMember.findFirst({ where: { id: memberId, clubId: id } });
  if (!member) throw notFound("Integrante no encontrado");
  const updated = await prisma.clubMember.update({
    where: { id: memberId },
    data: input,
    select: { id: true, role: true, isActive: true, user: { select: staffUserSelect } },
  });
  res.json({ member: updated });
}
