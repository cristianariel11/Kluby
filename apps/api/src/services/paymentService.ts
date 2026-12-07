import { createHmac, timingSafeEqual } from "node:crypto";
import type { Request } from "express";
import type { Payment } from "../generated/prisma/client.js";
import type { ClubPlan, PaymentType } from "../generated/prisma/enums.js";
import { conflict, HttpError } from "../lib/http.js";
import { prisma, type Tx } from "../lib/prisma.js";
import { generateCode } from "../utils/crypto.js";
import { dec, type DecimalLike, percentOf, round2 } from "../utils/money.js";
import { computeCommission } from "./commissionService.js";
import { getBalance } from "./loyaltyService.js";
import { notify } from "./notificationService.js";

/**
 * Pagos de Kluby.
 *
 * provider "DEMO": el pago se aprueba al instante (para la tesis y entornos sin credenciales).
 * provider "MERCADOPAGO": se crea una preferencia de Checkout Pro; el pago se confirma por webhook.
 *
 * Convención de Payment.externalReference:
 *   demo:<código>         pago DEMO
 *   pref:<preferenceId>   preferencia de Mercado Pago creada, pago todavía pendiente
 *   mp:<paymentId>        pago aprobado en Mercado Pago (necesario para reintegros)
 *   order:<orderId>       pagos de consumo (vinculan el pago con el pedido)
 *   refund-of:<paymentId> reintegros
 * La preferencia de Mercado Pago lleva external_reference = Payment.id.
 */

const MP_API = "https://api.mercadopago.com";

export const isMercadoPagoEnabled = () => Boolean(process.env.MP_ACCESS_TOKEN);
const isSandbox = () => (process.env.MP_SANDBOX ?? "true").toLowerCase() !== "false";
/**
 * sandbox_init_point solo sirve para los tokens viejos "TEST-...". Las credenciales de prueba
 * actuales son "APP_USR-..." de un usuario vendedor de prueba: se prueban con init_point,
 * entrando con una cuenta compradora de prueba (con sandbox_init_point da "algo anduvo mal").
 */
const useSandboxCheckoutUrl = () => isSandbox() && (process.env.MP_ACCESS_TOKEN ?? "").startsWith("TEST-");

/**
 * URL de la web (back_urls de Mercado Pago, links de mails). En Vercel la web y la API comparten
 * dominio, así que sin PUBLIC_APP_URL se usa API_PUBLIC_URL o el dominio de producción del proyecto.
 */
export const publicAppUrl = () => {
  const vercelUrl = process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : undefined;
  const url = process.env.PUBLIC_APP_URL || process.env.API_PUBLIC_URL || vercelUrl || "http://localhost:3000";
  return url.replace(/\/+$/, "");
};

/** URL pública de esta API (para el notification_url de Mercado Pago). */
export function apiBaseUrl(req: Request): string {
  if (process.env.API_PUBLIC_URL) return process.env.API_PUBLIC_URL.replace(/\/+$/, "");
  const proto = (req.header("x-forwarded-proto") ?? req.protocol).split(",")[0].trim();
  const host = (req.header("x-forwarded-host") ?? req.header("host") ?? "localhost").split(",")[0].trim();
  return `${proto}://${host}`;
}

async function mpFetch<T>(path: string, init: RequestInit & { idempotencyKey?: string } = {}): Promise<T> {
  const token = process.env.MP_ACCESS_TOKEN;
  if (!token) throw new HttpError(503, "Mercado Pago no está configurado (falta MP_ACCESS_TOKEN)");
  const response = await fetch(`${MP_API}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      ...(init.idempotencyKey ? { "X-Idempotency-Key": init.idempotencyKey } : {}),
      ...init.headers,
    },
  });
  const text = await response.text();
  const body = text ? JSON.parse(text) : {};
  if (!response.ok) {
    console.error("Mercado Pago respondió", response.status, body);
    throw new HttpError(502, "Mercado Pago rechazó la operación", { status: response.status, error: body?.message });
  }
  return body as T;
}

// ───────────── Inicio de un pago ─────────────

export type StartPaymentInput = {
  reservationId: string;
  guestId?: string | null;
  orderId?: string | null;
  type: Exclude<PaymentType, "REFUND">;
  amount: DecimalLike;
  plan: ClubPlan;
  provider: "DEMO" | "MERCADOPAGO";
  title: string;
  payerEmail: string;
  /** Ruta de la web a la que vuelve el usuario después de pagar, por ejemplo /reservas/<id>. */
  returnPath: string;
  apiBase: string;
};

export type StartPaymentResult = {
  payment: Payment;
  status: "APPROVED" | "PENDING";
  checkoutUrl?: string;
  preferenceId?: string;
};

export async function startPayment(input: StartPaymentInput): Promise<StartPaymentResult> {
  const amount = round2(input.amount);
  const split = computeCommission(amount, input.plan);
  // Un monto 0 (por ejemplo mesa sin seña) no pasa por Mercado Pago.
  const provider = amount.lte(0) ? "DEMO" : input.provider;
  const baseData = {
    reservationId: input.reservationId,
    guestId: input.guestId ?? null,
    type: input.type,
    amount: split.amount,
    commissionAmount: split.commissionAmount,
    netToClub: split.netToClub,
    provider,
  };

  if (provider === "DEMO") {
    const payment = await prisma.$transaction(async (tx) => {
      const created = await tx.payment.create({
        data: {
          ...baseData,
          status: "APPROVED",
          externalReference: input.orderId ? `order:${input.orderId}` : `demo:${generateCode(12)}`,
        },
      });
      await applyPaymentEffects(tx, created, { allowLateConfirmation: false });
      return created;
    });
    return { payment, status: "APPROVED" };
  }

  if (!isMercadoPagoEnabled()) {
    throw new HttpError(503, "Mercado Pago no está configurado en este entorno. Usá provider: \"DEMO\".");
  }

  const payment = await prisma.payment.create({
    data: {
      ...baseData,
      status: "PENDING",
      externalReference: input.orderId ? `order:${input.orderId}` : null,
    },
  });

  const appUrl = publicAppUrl();
  const separator = input.returnPath.includes("?") ? "&" : "?";
  const backUrl = (result: string) => `${appUrl}${input.returnPath}${separator}pago=${result}&paymentId=${payment.id}`;
  const notificationUrl = `${input.apiBase}/api/webhooks/mercadopago`;

  try {
    const preference = await mpFetch<{ id: string; init_point: string; sandbox_init_point: string }>(
      "/checkout/preferences",
      {
        method: "POST",
        idempotencyKey: payment.id,
        body: JSON.stringify({
          items: [
            {
              id: payment.id,
              title: input.title,
              quantity: 1,
              unit_price: amount.toNumber(),
              currency_id: "ARS",
            },
          ],
          // En sandbox, un email que no sea de un usuario de prueba hace fallar el checkout
          // ("Oh, no, algo anduvo mal"): el comprador lo ingresa en Mercado Pago.
          ...(isSandbox() ? {} : { payer: { email: input.payerEmail } }),
          external_reference: payment.id,
          back_urls: { success: backUrl("aprobado"), failure: backUrl("rechazado"), pending: backUrl("pendiente") },
          // Mercado Pago solo acepta auto_return / notification_url con URLs públicas.
          ...(appUrl.startsWith("https://") ? { auto_return: "approved" } : {}),
          ...(notificationUrl.startsWith("https://") ? { notification_url: notificationUrl } : {}),
          statement_descriptor: "KLUBY",
          metadata: { kluby_payment_id: payment.id, reservation_id: input.reservationId },
        }),
      },
    );
    const updated = await prisma.payment.update({
      where: { id: payment.id },
      data: { externalReference: input.orderId ? `order:${input.orderId}` : `pref:${preference.id}` },
    });
    return {
      payment: updated,
      status: "PENDING",
      preferenceId: preference.id,
      checkoutUrl: useSandboxCheckoutUrl() ? preference.sandbox_init_point : preference.init_point,
    };
  } catch (error) {
    await prisma.payment.update({ where: { id: payment.id }, data: { status: "REJECTED" } });
    throw error;
  }
}

// ───────────── Efectos de un pago aprobado ─────────────

async function lockRow(tx: Tx, table: "Reservation" | "ReservationGuest" | "Order" | "Payment" | "ClubTable", id: string) {
  // Bloqueo pesimista de la fila hasta el final de la transacción.
  await tx.$queryRawUnsafe(`SELECT id FROM "${table}" WHERE id = $1::uuid FOR UPDATE`, id);
}

export async function uniqueTicketCode(tx: Tx): Promise<string> {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const code = `T${generateCode(9)}`;
    const taken = await tx.reservationGuest.findUnique({ where: { ticketCode: code }, select: { id: true } });
    if (!taken) return code;
  }
  throw new HttpError(500, "No se pudo generar el ticket");
}

/** ¿La mesa tiene otra reserva vigente que no sea esta? */
export async function tableHasOtherActiveReservation(tx: Tx, tableId: string, excludeReservationId?: string) {
  const now = new Date();
  const other = await tx.reservation.findFirst({
    where: {
      tableId,
      id: excludeReservationId ? { not: excludeReservationId } : undefined,
      OR: [
        { status: { in: ["CONFIRMED", "CHECKED_IN"] } },
        { status: "PENDING_PAYMENT", expiresAt: { gt: now } },
      ],
    },
    select: { id: true },
  });
  return Boolean(other);
}

/**
 * Aplica las consecuencias de un pago APPROVED dentro de una transacción.
 * allowLateConfirmation: un pago de Mercado Pago puede llegar después de vencido el hold;
 * si la mesa sigue libre, la reserva se confirma igual.
 */
export async function applyPaymentEffects(tx: Tx, payment: Payment, opts: { allowLateConfirmation: boolean }) {
  if (payment.type === "DEPOSIT" || payment.type === "FULL") {
    await lockRow(tx, "Reservation", payment.reservationId);
    const reservation = await tx.reservation.findUniqueOrThrow({
      where: { id: payment.reservationId },
      include: { event: { select: { name: true } }, table: { select: { label: true } } },
    });
    if (reservation.status === "CONFIRMED" || reservation.status === "CHECKED_IN") return;

    const now = new Date();
    const holdExpired =
      reservation.status === "EXPIRED" ||
      (reservation.status === "PENDING_PAYMENT" && reservation.expiresAt && reservation.expiresAt <= now);
    if (reservation.status !== "PENDING_PAYMENT" && reservation.status !== "EXPIRED") {
      throw conflict(`La reserva está ${reservation.status} y no se puede confirmar`);
    }
    if (holdExpired) {
      if (!opts.allowLateConfirmation) throw new HttpError(410, "El tiempo para pagar venció. Volvé a reservar la mesa.");
      await lockRow(tx, "ClubTable", reservation.tableId);
      if (await tableHasOtherActiveReservation(tx, reservation.tableId, reservation.id)) {
        throw conflict("La mesa ya fue tomada por otra reserva");
      }
      // Si el job ya había devuelto los puntos canjeados, se vuelven a debitar.
      if (reservation.status === "EXPIRED" && reservation.loyaltyPointsRedeemed > 0) {
        const hasDebit = await tx.loyaltyTransaction.findFirst({
          where: { reservationId: reservation.id, type: "REDEEMED" },
        });
        if (!hasDebit) {
          const balance = await getBalance(reservation.userId, reservation.clubId, tx);
          if (balance < reservation.loyaltyPointsRedeemed) throw conflict("Ya no tenés los puntos canjeados");
          await tx.loyaltyTransaction.create({
            data: {
              userId: reservation.userId,
              clubId: reservation.clubId,
              reservationId: reservation.id,
              type: "REDEEMED",
              points: reservation.loyaltyPointsRedeemed,
            },
          });
        }
      }
    }

    await tx.reservation.update({
      where: { id: reservation.id },
      data: { status: "CONFIRMED", confirmedAt: now, expiresAt: null },
    });
    await notify(
      {
        userId: reservation.userId,
        title: "¡Reserva confirmada!",
        message: `Tu mesa ${reservation.table.label} para ${reservation.event.name} está confirmada. Código: ${reservation.code}`,
        linkUrl: `/reservas/${reservation.id}`,
      },
      tx,
    );
    return;
  }

  if (payment.type === "GUEST_SHARE") {
    if (!payment.guestId) throw new HttpError(500, "Pago de invitado sin guestId");
    await lockRow(tx, "ReservationGuest", payment.guestId);
    const guest = await tx.reservationGuest.findUniqueOrThrow({
      where: { id: payment.guestId },
      include: { reservation: { include: { event: { select: { name: true } } } }, user: { select: { fullName: true } } },
    });
    if (guest.status === "CONFIRMED") return;
    if (guest.status !== "ACCEPTED_PENDING_PAYMENT") throw conflict("Tu lugar en la mesa ya no está disponible");
    if (!["CONFIRMED", "CHECKED_IN"].includes(guest.reservation.status)) {
      throw conflict("La mesa ya no está activa");
    }
    const ticketCode = await uniqueTicketCode(tx);
    await tx.reservationGuest.update({ where: { id: guest.id }, data: { status: "CONFIRMED", ticketCode } });
    await notify(
      {
        userId: guest.userId,
        title: "¡Estás en la mesa!",
        message: `Tu lugar para ${guest.reservation.event.name} está pago. Tu ticket: ${ticketCode}`,
        linkUrl: `/reservas/${guest.reservationId}`,
      },
      tx,
    );
    await notify(
      {
        userId: guest.reservation.userId,
        title: "Un invitado pagó su parte",
        message: `${guest.user.fullName} confirmó su lugar en tu mesa.`,
        linkUrl: `/reservas/${guest.reservationId}`,
      },
      tx,
    );
    return;
  }

  if (payment.type === "CONSUMPTION") {
    const orderId = payment.externalReference?.startsWith("order:") ? payment.externalReference.slice(6) : null;
    if (!orderId) throw new HttpError(500, "Pago de consumo sin pedido asociado");
    await lockRow(tx, "Order", orderId);
    const order = await tx.order.findUniqueOrThrow({ where: { id: orderId } });
    if (order.status === "PAID" || order.status === "DELIVERED") return;
    if (order.status !== "PENDING") throw conflict(`El pedido está ${order.status}`);
    await tx.order.update({ where: { id: orderId }, data: { status: "PAID" } });
  }
}

// ───────────── Webhook de Mercado Pago ─────────────

type MpPayment = {
  id: number;
  status: "approved" | "pending" | "in_process" | "rejected" | "cancelled" | "refunded" | "charged_back" | string;
  external_reference: string | null;
  transaction_amount: number;
};

/**
 * Verifica la firma `x-signature` si MP_WEBHOOK_SECRET está configurado.
 * Igual se consulta el pago a la API de Mercado Pago, que es la fuente de verdad.
 */
export function verifyMercadoPagoSignature(req: Request, dataId: string): boolean {
  const secret = process.env.MP_WEBHOOK_SECRET;
  if (!secret) return true;
  const signature = req.header("x-signature") ?? "";
  const requestId = req.header("x-request-id") ?? "";
  const parts = Object.fromEntries(signature.split(",").map((p) => p.trim().split("=") as [string, string]));
  if (!parts.ts || !parts.v1) return false;
  const manifest = `id:${dataId.toLowerCase()};request-id:${requestId};ts:${parts.ts};`;
  const expected = createHmac("sha256", secret).update(manifest).digest("hex");
  const a = Buffer.from(expected);
  const b = Buffer.from(parts.v1);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function handleMercadoPagoPayment(mpPaymentId: string) {
  const mp = await mpFetch<MpPayment>(`/v1/payments/${encodeURIComponent(mpPaymentId)}`);
  const paymentId = mp.external_reference;
  if (!paymentId || !/^[0-9a-f-]{36}$/i.test(paymentId)) return { ignored: true, reason: "sin external_reference" };

  const payment = await prisma.payment.findUnique({ where: { id: paymentId } });
  if (!payment) return { ignored: true, reason: "pago desconocido" };

  if (mp.status === "approved") {
    if (dec(mp.transaction_amount).lt(payment.amount)) {
      console.error("Monto de Mercado Pago menor al esperado", { paymentId, mp: mp.transaction_amount });
      return { ignored: true, reason: "monto inconsistente" };
    }
    try {
      await prisma.$transaction(async (tx) => {
        await lockRow(tx, "Payment", payment.id);
        const fresh = await tx.payment.findUniqueOrThrow({ where: { id: payment.id } });
        if (fresh.status === "APPROVED" || fresh.status === "REFUNDED") return;
        const approved = await tx.payment.update({
          where: { id: payment.id },
          data: {
            status: "APPROVED",
            // Los pagos de consumo conservan la referencia al pedido.
            externalReference: fresh.type === "CONSUMPTION" ? fresh.externalReference : `mp:${mp.id}`,
          },
        });
        await applyPaymentEffects(tx, approved, { allowLateConfirmation: true });
      });
      return { ok: true, status: "APPROVED" };
    } catch (error) {
      if (!(error instanceof HttpError)) throw error;
      // El pago entró pero ya no se puede cumplir (mesa tomada, invitado rechazado...): se devuelve.
      await mpFetch(`/v1/payments/${mp.id}/refunds`, { method: "POST", idempotencyKey: `auto-refund-${payment.id}`, body: "{}" });
      await prisma.$transaction(async (tx) => {
        await tx.payment.update({
          where: { id: payment.id },
          data: { status: "REFUNDED", externalReference: payment.type === "CONSUMPTION" ? payment.externalReference : `mp:${mp.id}` },
        });
        await tx.payment.create({
          data: {
            reservationId: payment.reservationId,
            guestId: payment.guestId,
            type: "REFUND",
            status: "APPROVED",
            amount: payment.amount,
            commissionAmount: payment.commissionAmount,
            netToClub: payment.netToClub,
            provider: "MERCADOPAGO",
            externalReference: `refund-of:${payment.id}`,
          },
        });
        const reservation = await tx.reservation.findUniqueOrThrow({ where: { id: payment.reservationId } });
        const guest = payment.guestId ? await tx.reservationGuest.findUnique({ where: { id: payment.guestId } }) : null;
        await notify(
          {
            userId: guest?.userId ?? reservation.userId,
            title: "Pago devuelto",
            message: `No pudimos confirmar tu pago (${error.message}). Te devolvimos el 100% por Mercado Pago.`,
            linkUrl: `/reservas/${reservation.id}`,
          },
          tx,
        );
      });
      return { ok: true, status: "REFUNDED", reason: error.message };
    }
  }

  if (["rejected", "cancelled"].includes(mp.status) && payment.status === "PENDING") {
    await prisma.payment.update({ where: { id: payment.id }, data: { status: "REJECTED" } });
    return { ok: true, status: "REJECTED" };
  }
  return { ok: true, status: payment.status, mpStatus: mp.status };
}

/**
 * Revisa en Mercado Pago los pagos PENDING recientes del usuario (como anfitrión o invitado) y aplica
 * los que ya se aprobaron o rechazaron. Respaldo del webhook para el botón "Actualizar" de Mis Mesas.
 * La preferencia lleva external_reference = id del Payment, así que se busca por ese valor.
 */
export async function reconcilePendingPaymentsForUser(userId: string) {
  const pending = await prisma.payment.findMany({
    where: {
      provider: "MERCADOPAGO",
      status: "PENDING",
      createdAt: { gte: new Date(Date.now() - 48 * 60 * 60 * 1000) },
      OR: [{ reservation: { userId } }, { guest: { userId } }],
    },
    orderBy: { createdAt: "desc" },
    take: 10,
  });
  let updated = 0;
  for (const payment of pending) {
    try {
      const search = await mpFetch<{ results: MpPayment[] }>(
        `/v1/payments/search?external_reference=${payment.id}&sort=date_created&criteria=desc`,
      );
      const mp = search.results.find((r) => r.status === "approved") ?? search.results[0];
      if (!mp) continue;
      const result = await handleMercadoPagoPayment(String(mp.id));
      if ("status" in result && result.status !== "PENDING") updated++;
    } catch (error) {
      console.error("No se pudo revisar un pago pendiente en Mercado Pago", { paymentId: payment.id, error });
    }
  }
  return { checked: pending.length, updated };
}

// ───────────── Reintegros ─────────────

export type PlannedRefund = { payment: Payment; percent: number; amount: ReturnType<typeof round2> };

/**
 * Ejecuta en el proveedor los reintegros planeados (fuera de la transacción de base de datos).
 * Si Mercado Pago falla se corta antes de tocar la base.
 */
export async function executeProviderRefunds(refunds: PlannedRefund[]) {
  for (const refund of refunds) {
    if (refund.amount.lte(0)) continue;
    if (refund.payment.provider !== "MERCADOPAGO") continue;
    const ref = refund.payment.externalReference ?? "";
    let mpPaymentId = ref.startsWith("mp:") ? ref.slice(3) : null;
    if (!mpPaymentId) {
      // Pagos de consumo: la referencia apunta al pedido, se busca el pago por external_reference.
      const search = await mpFetch<{ results: { id: number; status: string }[] }>(
        `/v1/payments/search?external_reference=${refund.payment.id}&sort=date_created&criteria=desc`,
      );
      const approved = search.results.find((r) => r.status === "approved");
      if (!approved) throw new HttpError(502, "No se encontró el pago en Mercado Pago para reintegrar");
      mpPaymentId = String(approved.id);
    }
    await mpFetch(`/v1/payments/${mpPaymentId}/refunds`, {
      method: "POST",
      idempotencyKey: `refund-${refund.payment.id}-${refund.percent}`,
      body: JSON.stringify(refund.percent >= 100 ? {} : { amount: refund.amount.toNumber() }),
    });
  }
}

export function planRefund(payment: Payment, percent: number): PlannedRefund {
  return { payment, percent, amount: percentOf(payment.amount, percent) };
}

/** Registra en la base los reintegros ya ejecutados. */
export async function recordRefunds(tx: Tx, refunds: PlannedRefund[]) {
  for (const { payment, percent, amount } of refunds) {
    if (amount.lte(0)) continue;
    const commissionBack = percentOf(payment.commissionAmount, percent);
    await tx.payment.create({
      data: {
        reservationId: payment.reservationId,
        guestId: payment.guestId,
        type: "REFUND",
        status: "APPROVED",
        amount,
        commissionAmount: commissionBack,
        netToClub: round2(amount.sub(commissionBack)),
        provider: payment.provider,
        externalReference: `refund-of:${payment.id}`,
      },
    });
    if (percent >= 100) await tx.payment.update({ where: { id: payment.id }, data: { status: "REFUNDED" } });
  }
}
