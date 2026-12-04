"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { formatMoney, formatNight, reservationLabel } from "@/lib/format";
import { Reservation } from "@/lib/types";

export default function ReservationsPage() {
  const { user, ready } = useAuth();
  const [reservations, setReservations] = useState<Reservation[]>([]);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!ready || user?.role !== "CLIENT") return;
    api<{ reservations: Reservation[] }>("/reservations")
      .then((data) => setReservations(data.reservations))
      .catch((reason: Error) => setError(reason.message));
  }, [ready, user]);

  if (!ready) return <p className="muted">Cargando…</p>;
  if (!user) return <p className="lede">Entrá para ver tus reservas.</p>;
  if (user.role !== "CLIENT") return <p className="lede">Las reservas de mesas están en la cuenta de cliente.</p>;

  return (
    <div className="stack">
      <div>
        <p className="kicker">Mis reservas</p>
        <h1>Tus mesas</h1>
      </div>
      {error && <p className="error">{error}</p>}
      {reservations.map((reservation) => (
        <Link className="card" key={reservation.id} href={`/reservas/${reservation.id}`}>
          <div className="split">
            <div>
              <h2>{reservation.table?.event?.club?.name}</h2>
              <p>
                {reservation.table?.name} · {reservation.guests} personas
              </p>
              {reservation.table?.event && (
                <p>{formatNight(reservation.table.event.date, reservation.table.event.startTime)}</p>
              )}
            </div>
            <div>
              <span className="pill">{reservationLabel[reservation.status]}</span>
              <p className="price">{formatMoney(reservation.table?.price ?? reservation.payment?.amount ?? 0)}</p>
            </div>
          </div>
        </Link>
      ))}
      {!error && reservations.length === 0 && <p className="muted">Todavía no reservaste.</p>}
    </div>
  );
}
