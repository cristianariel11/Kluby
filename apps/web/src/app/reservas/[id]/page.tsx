"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { QrCode } from "@/components/QrCode";
import { api } from "@/lib/api";
import { formatMoney, formatNight, reservationLabel } from "@/lib/format";
import { Reservation } from "@/lib/types";

export default function ReservationPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const [reservation, setReservation] = useState<Reservation | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    api<{ reservation: Reservation }>(`/reservations/${params.id}`)
      .then((data) => setReservation(data.reservation))
      .catch((reason: Error) => setError(reason.message));
  }, [params.id]);

  async function cancel() {
    setError("");
    try {
      const data = await api<{ reservation: Reservation }>(`/reservations/${params.id}/cancel`, { method: "POST" });
      setReservation(data.reservation);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "No se pudo cancelar");
    }
  }

  if (error && !reservation) return <p className="error">{error}</p>;
  if (!reservation) return <p className="muted">Cargando la reserva…</p>;
  const event = reservation.table?.event;
  const canCancel = reservation.status === "PENDING_PAYMENT" || reservation.status === "CONFIRMED";

  return (
    <div className="grid-2">
      <div className="stack">
        <div>
          <p className="kicker">{event?.club?.name}</p>
          <h1>{reservation.table?.name}</h1>
          <p className="lede">{event ? formatNight(event.date, event.startTime) : ""}</p>
          <p>
            {reservation.guests} personas · {reservation.table?.zone}
          </p>
          <p className="price">{formatMoney(reservation.table?.price ?? 0)}</p>
          <span className="pill">{reservationLabel[reservation.status]}</span>
        </div>
        {error && <p className="error">{error}</p>}
        <div className="row">
          {reservation.status === "PENDING_PAYMENT" && (
            <Link className="btn btn-gold" href={`/reservas/${reservation.id}/pagar`}>
              Pagar
            </Link>
          )}
          {canCancel && (
            <button className="btn btn-danger" type="button" onClick={cancel}>
              Cancelar reserva
            </button>
          )}
          <button className="btn btn-ghost" type="button" onClick={() => router.push("/reservas")}>
            Volver
          </button>
        </div>
      </div>
      <aside className="panel">
        {reservation.qrToken && reservation.status !== "CANCELLED" ? (
          <>
            <h2>Entrada</h2>
            <p className="muted">Mostrá este QR en la puerta. Se valida una sola vez.</p>
            <QrCode value={reservation.qrToken} />
            <p className="muted">{reservation.qrToken}</p>
          </>
        ) : (
          <p className="muted">El QR aparece cuando el pago queda confirmado.</p>
        )}
      </aside>
    </div>
  );
}
