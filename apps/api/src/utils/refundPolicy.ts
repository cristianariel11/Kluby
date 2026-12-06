import { z } from "zod";
import { hoursUntil } from "./time.js";

/**
 * Política de reintegro de un boliche (columna Club.refundPolicy).
 * Cada tramo dice: "si cancelás con al menos N horas de anticipación, se devuelve X %".
 * Se aplica el tramo de mayor anticipación que se cumpla; si ninguno se cumple, 0 %.
 */
export const refundTierSchema = z.object({
  minHoursBefore: z.number().int().min(0).max(24 * 30),
  refundPercent: z.number().int().min(0).max(100),
});

export const refundPolicySchema = z.object({
  tiers: z.array(refundTierSchema).min(1).max(10),
});

export type RefundPolicy = z.infer<typeof refundPolicySchema>;

export const DEFAULT_REFUND_POLICY: RefundPolicy = {
  tiers: [
    { minHoursBefore: 72, refundPercent: 100 },
    { minHoursBefore: 48, refundPercent: 50 },
    { minHoursBefore: 24, refundPercent: 25 },
  ],
};

export function normalizeRefundPolicy(raw: unknown): RefundPolicy {
  const parsed = refundPolicySchema.safeParse(raw);
  return parsed.success ? parsed.data : DEFAULT_REFUND_POLICY;
}

export type RefundQuote = {
  hoursBefore: number;
  refundPercent: number;
  appliedTier: z.infer<typeof refundTierSchema> | null;
};

export function quoteRefund(policyRaw: unknown, eventStart: Date, now = new Date()): RefundQuote {
  const policy = normalizeRefundPolicy(policyRaw);
  const hoursBefore = hoursUntil(eventStart, now);
  const tier =
    [...policy.tiers]
      .sort((a, b) => b.minHoursBefore - a.minHoursBefore)
      .find((t) => hoursBefore >= t.minHoursBefore) ?? null;
  return {
    hoursBefore: Math.max(0, Math.round(hoursBefore * 10) / 10),
    refundPercent: hoursBefore <= 0 ? 0 : (tier?.refundPercent ?? 0),
    appliedTier: tier,
  };
}
