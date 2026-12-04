"use client";

import { useParams, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { formatMoney, formatNight, tableLabel } from "@/lib/format";
import { Event, Reservation } from "@/lib/types";

export default function EventPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const { user } = useAuth();
  const [event, setEvent] = useState<Event | null>(null);
  const [guests, setGuests] = useState<Record<string, number>>({});
  const [error, setError] = useState("");
  const [pendingId, setPendingId] = useState("");

  useEffect(() => {
    api<{ event: Event }>(`/events/${params.id}`)
      .then((data) => setEvent(data.event))
      .catch((reason: Error) => setError(reason.message));
  }, [params.id]);

  async function reserve(tableId: string, capacity: number) {
    if (!user) {
      router.push(`/login?next=/eventos/${params.id}`);
      return;
    }
    if (user.role !== "CLIENT") {
      setError("Para reservar entrá con una cuenta de cliente.");
      return;
    }
    const count = guests[tableId] ?? 1;
    if (count > capacity) {
      setError(`La mesa es para hasta ${capacity} personas.`);
      return;
    }
    setPendingId(tableId);
    setError("");
    try {
      const data = await api<{ reservation: Reservation }>("/reservations", {
        method: "POST",
        body: JSON.stringify({ tableId, guests: count }),
      });
      router.push(`/reservas/${data.reservation.id}/pagar`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "No se pudo reservar");
      setPendingId("");
    }
  }

  if (error && !event) return <p className="error">{error}</p>;
  if (!event) return <p className="muted">Cargando la fecha…</p>;

  return (
    <div className="stack">
      <div>
        <p className="kicker">{event.club?.name}</p>
        <h1>{event.name}</h1>
        <p className="lede">{formatNight(event.date, event.startTime)}</p>
      </div>
      {error && <p className="error">{error}</p>}
      <div className="mesa-grid">
        {(event.tables ?? []).map((table) => {
          const free = table.status === "AVAILABLE";
          return (
            <article className="mesa" key={table.id}>
              <header>
                <div>
                  <p className="kicker">{table.zone}</p>
                  <h3>{table.name}</h3>
                </div>
                <span className={`pill ${free ? "ok" : "busy"}`}>{tableLabel[table.status]}</span>
              </header>
              <p className="price">{formatMoney(table.price)}</p>
              <p>Hasta {table.capacity} personas</p>
              {free && (
                <div className="form">
                  <label className="field">
                    <span>Personas</span>
                    <input
                      type="number"
                      min={1}
                      max={table.capacity}
                      value={guests[table.id] ?? 1}
                      onChange={(change) =>
                        setGuests((current) => ({ ...current, [table.id]: Number(change.target.value) }))
                      }
                    />
                  </label>
                  <button
                    className="btn btn-gold"
                    type="button"
                    disabled={pendingId === table.id}
                    onClick={() => reserve(table.id, table.capacity)}
                  >
                    {pendingId === table.id ? "Reservando…" : "Reservar"}
                  </button>
                </div>
              )}
            </article>
          );
        })}
      </div>
    </div>
  );
}
