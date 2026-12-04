"use client";

import Link from "next/link";
import { useAuth } from "@/lib/auth";

export function Header() {
  const { user, ready, logout } = useAuth();

  return (
    <header className="nav">
      <Link href="/" className="brand">
        Kluby
      </Link>
      <nav>
        <Link href="/explorar">Explorar</Link>
        {user?.role === "CLIENT" && <Link href="/reservas">Mis reservas</Link>}
        {user?.role === "OWNER" && <Link href="/panel">Panel</Link>}
        {user?.role === "OWNER" && <Link href="/panel/validar">Validar QR</Link>}
      </nav>
      <div className="nav-end">
        {!ready ? null : user ? (
          <>
            <span className="who">{user.name}</span>
            <button className="btn btn-ghost" type="button" onClick={logout}>
              Salir
            </button>
          </>
        ) : (
          <>
            <Link className="btn btn-ghost" href="/login">
              Entrar
            </Link>
            <Link className="btn btn-gold" href="/registro">
              Crear cuenta
            </Link>
          </>
        )}
      </div>
    </header>
  );
}
