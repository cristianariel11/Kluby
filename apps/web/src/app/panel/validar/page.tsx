"use client";

import { FormEvent, useState } from "react";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { reservationLabel } from "@/lib/format";
import { Reservation } from "@/lib/types";

const resultCopy = {
  valid: "Entrada válida. Quedó marcada como usada.",
  used: "Este QR ya se usó.",
  invalid: "El código no corresponde a una reserva confirmada de tu boliche.",
};

export default function ValidatePage() {
  const { user, ready } = useAuth();
  const [result, setResult] = useState<keyof typeof resultCopy | "">("");
  const [reservation, setReservation] = useState<Reservation | null>(null);
  const [error, setError] = useState("");

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const token = String(new FormData(event.currentTarget).get("token") ?? "").trim();
    setError("");
    setResult("");
    setReservation(null);
    try {
      const data = await api<{ result: keyof typeof resultCopy; reservation: Reservation | null }>(
        `/reservations/validate/${encodeURIComponent(token)}`,
      );
      setResult(data.result);
      setReservation(data.reservation);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "No se pudo validar");
    }
  }

  if (!ready) return <p className="muted">Cargando…</p>;
  if (!user || user.role !== "OWNER") return <p className="lede">La validación es para la cuenta del dueño.</p>;

  return (
    <div className="grid-2">
      <div>
        <p className="kicker">Puerta</p>
        <h1>Validar entrada</h1>
        <p className="lede">Pegá el código del QR. Si está confirmado, la reserva pasa a ingresada.</p>
      </div>
      <form className="panel form" onSubmit={onSubmit}>
        <label className="field">
          <span>Código</span>
          <input name="token" required placeholder="seed-qr-luna-pista-4" />
        </label>
        <button className="btn btn-gold" type="submit">
          Validar
        </button>
        {error && <p className="error">{error}</p>}
        {result && <p className={result === "valid" ? "ok" : "error"}>{resultCopy[result]}</p>}
        {reservation && (
          <p>
            {reservation.user?.name} · {reservation.table?.name} · {reservationLabel[reservation.status]}
          </p>
        )}
      </form>
    </div>
  );
}
