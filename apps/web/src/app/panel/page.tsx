"use client";

import Link from "next/link";
import { FormEvent, useEffect, useState } from "react";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { formatNight } from "@/lib/format";
import { Club, Event } from "@/lib/types";

const emptyClub = { name: "", city: "", address: "", description: "" };

export default function PanelPage() {
  const { user, ready } = useAuth();
  const [club, setClub] = useState<Club | null>(null);
  const [events, setEvents] = useState<Event[]>([]);
  const [form, setForm] = useState(emptyClub);
  const [error, setError] = useState("");
  const [loaded, setLoaded] = useState(false);

  async function load() {
    const clubData = await api<{ club: Club | null }>("/owner/club");
    setClub(clubData.club);
    if (clubData.club) {
      setForm({
        name: clubData.club.name,
        city: clubData.club.city,
        address: clubData.club.address,
        description: clubData.club.description,
      });
      const eventData = await api<{ events: Event[] }>("/owner/events");
      setEvents(eventData.events);
    }
  }

  useEffect(() => {
    if (!ready || user?.role !== "OWNER") return;
    load()
      .catch((reason: Error) => setError(reason.message))
      .finally(() => setLoaded(true));
  }, [ready, user]);

  async function saveClub(event: FormEvent) {
    event.preventDefault();
    setError("");
    try {
      const data = await api<{ club: Club }>("/owner/club", {
        method: club ? "PATCH" : "POST",
        body: JSON.stringify(form),
      });
      setClub(data.club);
      if (!club) await load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "No se pudo guardar");
    }
  }

  async function createEvent(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formElement = event.currentTarget;
    const data = new FormData(formElement);
    setError("");
    try {
      await api("/owner/events", {
        method: "POST",
        body: JSON.stringify({
          name: data.get("name"),
          date: data.get("date"),
          startTime: data.get("startTime"),
        }),
      });
      formElement.reset();
      await load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "No se pudo crear la fecha");
    }
  }

  if (!ready || (user?.role === "OWNER" && !loaded)) return <p className="muted">Cargando el panel…</p>;
  if (!user) return <p className="lede">Entrá con la cuenta del dueño para armar la fecha.</p>;
  if (user.role !== "OWNER") return <p className="lede">Este panel es para quien tiene el boliche.</p>;

  return (
    <div className="stack">
      <div>
        <p className="kicker">Panel del dueño</p>
        <h1>{club ? club.name : "Tu boliche"}</h1>
      </div>
      {error && <p className="error">{error}</p>}
      <div className="grid-2">
        <form className="panel form" onSubmit={saveClub}>
          <h2>{club ? "Datos" : "Cargar boliche"}</h2>
          {(["name", "city", "address"] as const).map((key) => (
            <label className="field" key={key}>
              <span>{key === "name" ? "Nombre" : key === "city" ? "Ciudad" : "Dirección"}</span>
              <input
                required
                value={form[key]}
                onChange={(change) => setForm((current) => ({ ...current, [key]: change.target.value }))}
              />
            </label>
          ))}
          <label className="field">
            <span>Descripción</span>
            <textarea
              required
              minLength={10}
              value={form.description}
              onChange={(change) => setForm((current) => ({ ...current, description: change.target.value }))}
            />
          </label>
          <button className="btn btn-gold" type="submit">
            Guardar
          </button>
        </form>
        {club && (
          <div className="stack">
            <form className="panel form" onSubmit={createEvent}>
              <h2>Nueva fecha</h2>
              <label className="field">
                <span>Nombre</span>
                <input name="name" required placeholder="Sábado principal" />
              </label>
              <label className="field">
                <span>Día</span>
                <input name="date" type="date" required />
              </label>
              <label className="field">
                <span>Hora</span>
                <input name="startTime" type="time" required />
              </label>
              <button className="btn btn-gold" type="submit">
                Crear fecha
              </button>
            </form>
            {events.map((event) => (
              <Link className="card" key={event.id} href={`/panel/fechas/${event.id}`}>
                <div className="split">
                  <div>
                    <h3>{event.name}</h3>
                    <p>{formatNight(event.date, event.startTime)}</p>
                  </div>
                  <span className={`pill ${event.status === "PUBLISHED" ? "ok" : ""}`}>
                    {event.status === "PUBLISHED" ? "Publicada" : "Borrador"}
                  </span>
                </div>
              </Link>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
