import type { ClubPlan } from "../generated/prisma/enums.js";
import { dec, type DecimalLike, round2 } from "../utils/money.js";

/** Comisión B2B que Kluby cobra sobre cada pago, según el plan del boliche. */
export const COMMISSION_RATES: Record<ClubPlan, number> = {
  BASIC: 0.04,
  PREMIUM: 0.02,
};

export const commissionRate = (plan: ClubPlan) => COMMISSION_RATES[plan];

export function computeCommission(amount: DecimalLike, plan: ClubPlan) {
  const gross = round2(amount);
  const commissionAmount = round2(gross.mul(COMMISSION_RATES[plan]));
  const netToClub = round2(gross.sub(commissionAmount));
  return { amount: gross, commissionAmount, netToClub, rate: COMMISSION_RATES[plan] };
}

/** Descripción de los planes que expone GET /api/plans. */
export const PLANS = [
  {
    id: "BASIC" as const,
    name: "Básico",
    monthlyFeeArs: 0,
    commissionPercent: COMMISSION_RATES.BASIC * 100,
    features: [
      "Publicación de eventos y mapa de mesas 2D (hasta 3 pisos)",
      "Reservas con seña y pago online (Mercado Pago)",
      "Mesa Abierta (split bill) y chat de mesa",
      "Kluby Points propios del boliche",
      "Control de puerta por QR y equipo (Staff / Puerta)",
      "Facturación mensual: bruto, comisión y neto",
    ],
  },
  {
    id: "PREMIUM" as const,
    name: "Premium",
    monthlyFeeArs: Number(process.env.PREMIUM_MONTHLY_FEE_ARS ?? 29900),
    commissionPercent: COMMISSION_RATES.PREMIUM * 100,
    features: [
      "Todo lo del plan Básico",
      `Comisión reducida (${COMMISSION_RATES.PREMIUM * 100}% en lugar de ${COMMISSION_RATES.BASIC * 100}%)`,
      "Reportes avanzados: ventas por mes, comparativa de eventos, ocupación por mesa",
      "Ranking de clientes frecuentes y productos más vendidos",
    ],
  },
];

export const isZero = (value: DecimalLike) => dec(value).lte(0);
