"use client";

import { FormEvent, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { api } from "@/lib/api";
import { formatMoney, formatNight, reservationLabel, tableLabel } from "@/lib/format";
import { Event, Reservation } from "@/lib/types";

export default function OwnerEventPage() {
  const params = useParams<{ id: string }>();
  const [event, setEvent] = useState<Event | null>(null);
  const [reservations, setReservations] = useState<Reservation[]>([]);
  const [error, setError] = useState("");

  async function load() {
    const data = await api<{ event: Event; reservations: Reservation[] }>(`/owner/events/${params.id}`);
    setEvent(data.event);
    setReservations(data.reservations);
  }

  useEffect(() => {
    load().catch((reason: Error) => setError(reason.message));
  }, [params.id]);

  async function addTable(formEvent: FormEvent<HTMLFormElement>) {
    formEvent.preventDefault();
    const formElement = formEvent.currentTarget;
    const form = new FormData(formElement);
    setError("");
    try {
      await api(`/owner/events/${params.id}/tables`, {
        method: "POST",
        body: JSON.stringify({
          name: form.get("name"),
          zone: form.get("zone"),
          capacity: Number(form.get("capacity")),
          price: Number(form.get("price")),
        }),
      });
      formElement.reset();
      await load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "No se pudo cargar la mesa");
    }
  }

  async function publish(status: "DRAFT" | "PUBLISHED") {
    setError("");
    try {
      await api(`/owner/events/${params.id}`, {
        method: "PATCH",
        body: JSON.stringify({ status }),
      });
      await load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "No se pudo cambiar el estado");
    }
  }

  async function removeTable(id: string) {
    setError("");
    try {
      await api(`/owner/tables/${id}`, { method: "DELETE" });
      await load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "No se pudo borrar la mesa");
    }
  }

  if (!event && error) return <p className="error">{error}</p>;
  if (!event) return <p className="muted">Cargando la fecha…</p>;

  return (
    <div className="stack">
      <div className="split">
        <div>
          <p className="kicker">{event.status === "PUBLISHED" ? "Publicada" : "Borrador"}</p>
          <h1>{event.name}</h1>
          <p className="lede">{formatNight(event.date, event.startTime)}</p>
        </div>
        <button
          className="btn btn-gold"
          type="button"
          onClick={() => publish(event.status === "PUBLISHED" ? "DRAFT" : "PUBLISHED")}
        >
          {event.status === "PUBLISHED" ? "Pasar a borrador" : "Publicar"}
        </button>
      </div>
      {error && <p className="error">{error}</p>}
      <div className="grid-2">
        <div className="stack">
          {(event.tables ?? []).map((table) => (
            <article className="card" key={table.id}>
              <div className="split">
                <div>
                  <h3>
                    {table.zone} · {table.name}
                  </h3>
                  <p>
                    {formatMoney(table.price)} · hasta {table.capacity}
                  </p>
                </div>
                <span className="pill">{tableLabel[table.status]}</span>
              </div>
              {table.status === "AVAILABLE" && (
                <button className="btn btn-ghost" type="button" onClick={() => removeTable(table.id)}>
                  Borrar
                </button>
              )}
            </article>
          ))}
          <form className="panel form" onSubmit={addTable}>
            <h2>Agregar mesa</h2>
            <label className="field">
              <span>Nombre</span>
              <input name="name" required placeholder="VIP 3" />
            </label>
            <label className="field">
              <span>Zona</span>
              <input name="zone" required placeholder="VIP" />
            </label>
            <label className="field">
              <span>Capacidad</span>
              <input name="capacity" type="number" min={1} required />
            </label>
            <label className="field">
              <span>Precio</span>
              <input name="price" type="number" min={0} required />
            </label>
            <button className="btn btn-gold" type="submit">
              Agregar
            </button>
          </form>
        </div>
        <aside className="stack">
          <h2>Reservas</h2>
          {reservations.map((reservation) => (
            <article className="card" key={reservation.id}>
              <h3>{reservation.user?.name}</h3>
              <p>
                {reservation.table?.name} · {reservation.guests} personas
              </p>
              <span className="pill">{reservationLabel[reservation.status]}</span>
            </article>
          ))}
          {reservations.length === 0 && <p className="muted">Nadie reservó esta fecha todavía.</p>}
        </aside>
      </div>
    </div>
  );
}
