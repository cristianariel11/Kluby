import type { Request, Response } from "express";
import { HttpError } from "../lib/http.js";
import { prisma } from "../lib/prisma.js";
import { PLANS } from "../services/commissionService.js";
import { LOYALTY_RULES } from "../services/loyaltyService.js";
import { authUser } from "../middlewares/auth.js";
import {
  handleMercadoPagoPayment,
  isMercadoPagoEnabled,
  reconcilePendingPaymentsForUser,
  verifyMercadoPagoSignature,
} from "../services/paymentService.js";
import { runReservationMaintenance } from "../services/reservationJobs.js";

export async function health(_req: Request, res: Response) {
  let database: "ok" | "error" = "ok";
  try {
    await prisma.$queryRaw`SELECT 1`;
  } catch {
    database = "error";
  }
  res.status(database === "ok" ? 200 : 503).json({
    ok: database === "ok",
    service: "kluby-api",
    database,
    payments: { demo: true, mercadopago: isMercadoPagoEnabled() },
    time: new Date().toISOString(),
  });
}

export function plans(_req: Request, res: Response) {
  res.json({
    plans: PLANS,
    loyalty: LOYALTY_RULES,
    reservationHoldMinutes: Number(process.env.RESERVATION_TTL_MINUTES ?? 10),
  });
}

/**
 * Cron de Vercel (vercel.json → crons). Vercel envía `Authorization: Bearer <CRON_SECRET>`.
 * Sin CRON_SECRET configurado solo se permite fuera de producción.
 */
export async function reservationsJob(req: Request, res: Response) {
  const secret = process.env.CRON_SECRET;
  if (secret) {
    if (req.header("authorization") !== `Bearer ${secret}`) throw new HttpError(401, "No autorizado");
  } else if (process.env.NODE_ENV === "production") {
    throw new HttpError(401, "Configurá CRON_SECRET para habilitar el job");
  }
  res.json(await runReservationMaintenance());
}

/**
 * Webhook de Mercado Pago. Acepta el formato nuevo ({ type: "payment", data: { id } })
 * y el de IPN (?topic=payment&id=...). Siempre responde 200 rápido para que MP no reintente de más.
 */
export async function mercadoPagoWebhook(req: Request, res: Response) {
  const body = (req.body ?? {}) as { type?: string; action?: string; data?: { id?: string | number } };
  const topic = body.type ?? (req.query.type as string | undefined) ?? (req.query.topic as string | undefined);
  const dataId = String(body.data?.id ?? req.query["data.id"] ?? req.query.id ?? "");

  if (topic !== "payment" || !dataId) {
    res.status(200).json({ ignored: true });
    return;
  }
  if (!verifyMercadoPagoSignature(req, dataId)) {
    res.status(401).json({ message: "Firma inválida" });
    return;
  }
  try {
    const result = await handleMercadoPagoPayment(dataId);
    res.status(200).json(result);
  } catch (error) {
    console.error("Error procesando webhook de Mercado Pago", error);
    // 500 → Mercado Pago reintenta más tarde.
    res.status(500).json({ message: "Error procesando la notificación" });
  }
}

/**
 * Al volver del checkout, el navegador manda el payment_id que Mercado Pago agrega a la back_url.
 * Se procesa igual que el webhook: el estado se consulta a Mercado Pago, nunca se confía en el cliente.
 * Así la reserva se confirma aunque el webhook se demore o no llegue.
 */
export async function syncMercadoPagoPayment(req: Request, res: Response) {
  if (!isMercadoPagoEnabled()) {
    res.json({ ignored: true, reason: "Mercado Pago no está configurado" });
    return;
  }
  const mpPaymentId = String((req.body as { mpPaymentId?: unknown } | undefined)?.mpPaymentId ?? "");
  if (mpPaymentId && !/^\d{1,20}$/.test(mpPaymentId)) throw new HttpError(400, "payment_id inválido");
  try {
    // Sin payment_id (botón "Actualizar"): se revisan los pagos pendientes del usuario.
    res.json(mpPaymentId ? await handleMercadoPagoPayment(mpPaymentId) : await reconcilePendingPaymentsForUser(authUser(req).id));
  } catch (error) {
    if (error instanceof HttpError) throw error;
    console.error("Error sincronizando pago de Mercado Pago", error);
    throw new HttpError(502, "No pudimos consultar el pago en Mercado Pago");
  }
}
