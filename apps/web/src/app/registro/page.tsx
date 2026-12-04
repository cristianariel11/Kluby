"use client";

import { useRouter } from "next/navigation";
import { FormEvent, useState } from "react";
import { useAuth } from "@/lib/auth";
import { Role } from "@/lib/types";

export default function RegisterPage() {
  const { register } = useAuth();
  const router = useRouter();
  const [role, setRole] = useState<Role>("CLIENT");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setPending(true);
    setError("");
    try {
      const user = await register({
        name: String(form.get("name")),
        email: String(form.get("email")),
        password: String(form.get("password")),
        phone: String(form.get("phone") || ""),
        role,
      });
      router.push(user.role === "OWNER" ? "/panel" : "/explorar");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "No se pudo crear la cuenta");
      setPending(false);
    }
  }

  return (
    <div className="grid-2">
      <div>
        <p className="kicker">Cuenta</p>
        <h1>Entrá a la noche con nombre.</h1>
        <p className="lede">Una cuenta reserva mesas. La otra arma las fechas del boliche.</p>
      </div>
      <form className="panel form" onSubmit={onSubmit}>
        <div className="choice">
          <button className={role === "CLIENT" ? "on" : ""} type="button" onClick={() => setRole("CLIENT")}>
            <strong>Quiero reservar</strong>
            <div className="muted">Cliente</div>
          </button>
          <button className={role === "OWNER" ? "on" : ""} type="button" onClick={() => setRole("OWNER")}>
            <strong>Tengo un boliche</strong>
            <div className="muted">Dueño</div>
          </button>
        </div>
        <label className="field">
          <span>Nombre</span>
          <input name="name" required minLength={2} />
        </label>
        <label className="field">
          <span>Email</span>
          <input name="email" type="email" required />
        </label>
        <label className="field">
          <span>Teléfono</span>
          <input name="phone" />
        </label>
        <label className="field">
          <span>Contraseña</span>
          <input name="password" type="password" required minLength={6} />
        </label>
        {error && <p className="error">{error}</p>}
        <button className="btn btn-gold" disabled={pending} type="submit">
          {pending ? "Creando…" : "Crear cuenta"}
        </button>
      </form>
    </div>
  );
}
