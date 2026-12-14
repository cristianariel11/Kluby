import { Prisma } from "../generated/prisma/client.js";

export type DecimalLike = Prisma.Decimal | number | string;

export const dec = (value: DecimalLike) => new Prisma.Decimal(value);

/** Redondeo a centavos (half-up). */
export const round2 = (value: DecimalLike) => dec(value).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);

/** Porcentaje de un monto, redondeado a centavos. */
export const percentOf = (amount: DecimalLike, percent: number) => round2(dec(amount).mul(percent).div(100));

/**
 * Parte proporcional de una Mesa Abierta: total ÷ (invitados + anfitrión).
 * Se trunca a centavos para que la suma de todas las partes nunca supere el total de la mesa.
 */
export const shareOf = (total: DecimalLike, maxGuests: number) => dec(total).div(maxGuests + 1).toDecimalPlaces(2, Prisma.Decimal.ROUND_DOWN);

/**
 * Montos que el anfitrión puede pagar al confirmar.
 * - Estándar: seña o total de la mesa.
 * - Mesa Abierta: seña (tope: su parte) o su parte proporcional. Nunca el 100% de la mesa:
 *   las partes de los invitados (GUEST_SHARE) completan el total sin sobrepasarlo.
 */
export function hostPayable(r: { mode: string; totalAmount: DecimalLike; depositAmount: DecimalLike; maxGuests: number }) {
  if (r.mode !== "OPEN_TABLE") return { DEPOSIT: round2(r.depositAmount), FULL: round2(r.totalAmount) };
  const share = shareOf(r.totalAmount, r.maxGuests);
  return { DEPOSIT: Prisma.Decimal.min(dec(r.depositAmount), share), FULL: share };
}

export const sumDecimals = (values: DecimalLike[]) => values.reduce<Prisma.Decimal>((acc, v) => acc.add(v), dec(0));

/** Monto para textos al usuario: "$ 15.000" (es-AR, centavos solo si hay). */
export const formatArs = (value: DecimalLike) => `$ ${dec(value).toNumber().toLocaleString("es-AR", { maximumFractionDigits: 2 })}`;

export const toNumber = (value: DecimalLike | null | undefined) => (value == null ? 0 : dec(value).toNumber());
