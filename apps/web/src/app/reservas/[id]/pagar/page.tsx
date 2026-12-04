"use client";

import { useParams, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { formatMoney } from "@/lib/format";
import { Reservation } from "@/lib/types";

export default function PayPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const [reservation, setReservation] = useState<Reservation | null>(null);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);

  useEffect(() => {
    api<{ reservation: Reservation }>(`/reservations/${params.id}`)
      .then((data) => setReservation(data.reservation))
      .catch((reason: Error) => setError(reason.message));
  }, [params.id]);

  async function pay() {
    setPending(true);
    setError("");
    try {
      const data = await api<{ reservation: Reservation }>(`/reservations/${params.id}/pay`, { method: "POST" });
      router.push(`/reservas/${data.reservation.id}`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "No se pudo pagar");
      setPending(false);
    }
  }

  if (error && !reservation) return <p className="error">{error}</p>;
  if (!reservation) return <p className="muted">Cargando el pago…</p>;

  return (
    <div className="grid-2">
      <div>
        <p className="kicker">Pago simulado</p>
        <h1>Confirmá la mesa.</h1>
        <p className="lede">
          Este cobro no mueve dinero. Aprueba la reserva y genera el QR de entrada.
        </p>
      </div>
      <section className="panel stack">
        <div>
          <h2>{reservation.table?.event?.club?.name}</h2>
          <p>
            {reservation.table?.name} · {reservation.guests} personas
          </p>
          <p className="price">{formatMoney(reservation.table?.price ?? 0)}</p>
        </div>
        {reservation.status !== "PENDING_PAYMENT" ? (
          <p className="ok">Esta reserva ya no está pendiente de pago.</p>
        ) : (
          <button className="btn btn-gold" type="button" disabled={pending} onClick={pay}>
            {pending ? "Confirmando…" : "Confirmar pago simulado"}
          </button>
        )}
        {error && <p className="error">{error}</p>}
      </section>
    </div>
  );
}
