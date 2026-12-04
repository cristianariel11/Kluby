"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { FormEvent, Suspense, useState } from "react";
import { useAuth } from "@/lib/auth";

function LoginForm() {
  const { login } = useAuth();
  const router = useRouter();
  const params = useSearchParams();
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setPending(true);
    setError("");
    try {
      const user = await login(String(form.get("email")), String(form.get("password")));
      const next = params.get("next");
      router.push(next || (user.role === "OWNER" ? "/panel" : "/explorar"));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "No se pudo entrar");
      setPending(false);
    }
  }

  return (
    <div className="grid-2">
      <div>
        <p className="kicker">Entrar</p>
        <h1>Volvé a tu mesa.</h1>
        <p className="lede">
          Cuentas de prueba: cliente@kluby.test o dueno@kluby.test. La contraseña es kluby123.
        </p>
      </div>
      <form className="panel form" onSubmit={onSubmit}>
        <label className="field">
          <span>Email</span>
          <input name="email" type="email" required autoComplete="email" />
        </label>
        <label className="field">
          <span>Contraseña</span>
          <input name="password" type="password" required autoComplete="current-password" />
        </label>
        {error && <p className="error">{error}</p>}
        <button className="btn btn-gold" disabled={pending} type="submit">
          {pending ? "Entrando…" : "Entrar"}
        </button>
        <p className="muted">
          ¿No tenés cuenta? <Link href="/registro">Crear una</Link>
        </p>
      </form>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={<p className="muted">Cargando…</p>}>
      <LoginForm />
    </Suspense>
  );
}
