import { badRequest } from "../lib/http.js";
import { prisma, type Tx } from "../lib/prisma.js";
import { dec, type DecimalLike, round2 } from "../utils/money.js";

/**
 * Kluby Points: cada boliche tiene su propia "moneda".
 * - Club.pointValue = cuántos pesos vale 1 punto en ese boliche.
 * - Saldo = SUM(EARNED) - SUM(REDEEMED) por (usuario, boliche).
 */
export const LOYALTY_RULES = {
  /** Canje mínimo por reserva. */
  minRedeemPoints: Number(process.env.LOYALTY_MIN_REDEEM_POINTS ?? 100),
  /** Tope: los puntos pueden cubrir como máximo este % del precio de la mesa. */
  maxRedeemPercent: Number(process.env.LOYALTY_MAX_REDEEM_PERCENT ?? 30),
  /** Al cerrar la mesa se devuelve este % del consumo convertido a puntos del boliche. */
  earnPercent: Number(process.env.LOYALTY_EARN_PERCENT ?? 5),
};

type Db = Tx | typeof prisma;

export async function getBalance(userId: string, clubId: string, db: Db = prisma): Promise<number> {
  const rows = await db.loyaltyTransaction.groupBy({
    by: ["type"],
    where: { userId, clubId },
    _sum: { points: true },
  });
  const earned = rows.find((r) => r.type === "EARNED")?._sum.points ?? 0;
  const redeemed = rows.find((r) => r.type === "REDEEMED")?._sum.points ?? 0;
  return earned - redeemed;
}

export async function getBalances(userId: string) {
  const rows = await prisma.loyaltyTransaction.groupBy({
    by: ["clubId", "type"],
    where: { userId },
    _sum: { points: true },
  });
  const byClub = new Map<string, number>();
  for (const row of rows) {
    const sign = row.type === "EARNED" ? 1 : -1;
    byClub.set(row.clubId, (byClub.get(row.clubId) ?? 0) + sign * (row._sum.points ?? 0));
  }
  const clubs = await prisma.club.findMany({
    where: { id: { in: [...byClub.keys()] } },
    select: { id: true, name: true, logoUrl: true, zone: true, pointValue: true },
  });
  return clubs
    .map((club) => {
      const points = byClub.get(club.id) ?? 0;
      return {
        clubId: club.id,
        clubName: club.name,
        logoUrl: club.logoUrl,
        zone: club.zone,
        pointValue: club.pointValue,
        points,
        valueArs: round2(dec(points).mul(club.pointValue)).toNumber(),
      };
    })
    .sort((a, b) => b.points - a.points);
}

/**
 * Valida un canje en el checkout y devuelve el descuento en pesos.
 * Reglas: saldo suficiente, mínimo de canje y tope porcentual sobre el precio.
 */
export function quoteRedemption(params: {
  points: number;
  balance: number;
  pointValue: DecimalLike;
  baseAmount: DecimalLike;
}) {
  const { points, balance } = params;
  if (points <= 0) return { points: 0, discount: dec(0), maxPoints: 0 };
  const pointValue = dec(params.pointValue);
  const maxDiscount = round2(dec(params.baseAmount).mul(LOYALTY_RULES.maxRedeemPercent).div(100));
  const maxPoints = maxDiscount.div(pointValue).floor().toNumber();

  if (points < LOYALTY_RULES.minRedeemPoints) {
    throw badRequest(`El canje mínimo es de ${LOYALTY_RULES.minRedeemPoints} puntos`);
  }
  if (points > balance) {
    throw badRequest(`Saldo insuficiente: tenés ${balance} puntos en este boliche`);
  }
  if (points > maxPoints) {
    throw badRequest(
      `Los puntos pueden cubrir hasta el ${LOYALTY_RULES.maxRedeemPercent}% de la mesa (máximo ${maxPoints} puntos)`,
    );
  }
  return { points, discount: round2(pointValue.mul(points)), maxPoints };
}

/** Puntos que gana el anfitrión al cerrar la mesa. */
export function pointsForSpend(spend: DecimalLike, pointValue: DecimalLike): number {
  return dec(spend).mul(LOYALTY_RULES.earnPercent).div(100).div(pointValue).floor().toNumber();
}

/** Acredita EARNED por una reserva (idempotente: una sola vez por reserva). */
export async function earnForReservation(
  tx: Tx,
  params: { userId: string; clubId: string; reservationId: string; spend: DecimalLike; pointValue: DecimalLike },
) {
  const existing = await tx.loyaltyTransaction.findFirst({
    where: { reservationId: params.reservationId, type: "EARNED", userId: params.userId },
  });
  if (existing) return existing.points;
  const points = pointsForSpend(params.spend, params.pointValue);
  if (points <= 0) return 0;
  await tx.loyaltyTransaction.create({
    data: {
      userId: params.userId,
      clubId: params.clubId,
      reservationId: params.reservationId,
      type: "EARNED",
      points,
    },
  });
  return points;
}

/**
 * Devuelve puntos canjeados en una reserva que no se usó.
 * percent=100 borra el débito; un porcentaje menor reduce el débito proporcionalmente.
 * Devuelve cuántos puntos se restituyeron.
 */
export async function restoreRedeemedPoints(tx: Tx, reservationId: string, percent = 100): Promise<number> {
  const debits = await tx.loyaltyTransaction.findMany({ where: { reservationId, type: "REDEEMED" } });
  let restored = 0;
  for (const debit of debits) {
    const giveBack = Math.floor((debit.points * percent) / 100);
    if (giveBack <= 0) continue;
    restored += giveBack;
    if (giveBack >= debit.points) await tx.loyaltyTransaction.delete({ where: { id: debit.id } });
    else await tx.loyaltyTransaction.update({ where: { id: debit.id }, data: { points: debit.points - giveBack } });
  }
  return restored;
}
