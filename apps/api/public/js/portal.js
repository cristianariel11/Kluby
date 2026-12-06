// Utilidades comunes de los portales B2B (panel, publi, puerta): guardia de rol, header, scripts externos y CSV.
import { api, assetSrc, getUser, logout, refreshMe, requireSession, roleHome } from "./kluby-api.js";
import { $, escapeHtml, initials } from "./kluby-ui.js";

/**
 * Verifica sesión y rol antes de mostrar nada.
 * 1) Chequeo local inmediato (el <head> de cada portal ya lo hace para evitar parpadeos).
 * 2) Validación contra el servidor con /api/users/me: un token vencido redirige a login.
 * La página se mantiene oculta (html.is-guarding) hasta que el servidor confirma.
 * @param {string[]} roles roles permitidos
 * @returns {Promise<object|null>} usuario confirmado o null si se redirigió
 */
export async function guardPage(roles) {
  const local = requireSession();
  if (!local) return null;
  if (!roles.includes(local.role)) {
    location.replace(roleHome(local.role));
    return null;
  }
  try {
    const { user } = await refreshMe();
    if (!roles.includes(user.role)) {
      location.replace(roleHome(user.role));
      return null;
    }
    document.documentElement.classList.remove("is-guarding");
    return user;
  } catch {
    // apiFetch ya redirige ante 401; ante otros errores (sin red) se muestra igual con el usuario local.
    if (!getUser()) return null;
    document.documentElement.classList.remove("is-guarding");
    return local;
  }
}

/** Menú de usuario del header: avatar, nombre, rol y salir. */
export function renderUserMenu(user, { extraLinks = "" } = {}) {
  const slot = $("[data-user-menu]");
  if (!slot) return;
  const ROLE_LABEL = { CLUB_ADMIN: "Dueño", SUPER_ADMIN: "Super admin", STAFF: "Publi / RRPP", PUERTA: "Puerta", CLIENT: "Cliente" };
  slot.innerHTML = `
    <details class="user-menu">
      <summary class="avatar" aria-label="Menú de usuario">${
        user.profileImageUrl ? `<img src="${escapeHtml(assetSrc(user.profileImageUrl))}" alt="" />` : escapeHtml(initials(user.fullName))
      }</summary>
      <div class="user-menu-pop card">
        <strong>${escapeHtml(user.fullName)}</strong>
        <span class="muted small">${escapeHtml(user.email)} · ${ROLE_LABEL[user.role] ?? user.role}</span>
        <div class="stack" style="margin-top:12px">
          ${extraLinks}
          <a class="btn btn-ghost btn-sm btn-block" href="app.html">Abrir app de clientes</a>
          <button class="btn btn-danger btn-sm btn-block" data-logout>Cerrar sesión</button>
        </div>
      </div>
    </details>`;
  slot.querySelector("[data-logout]").addEventListener("click", logout);
  document.addEventListener("click", (e) => {
    const menu = slot.querySelector("details");
    if (menu?.open && !menu.contains(e.target)) menu.open = false;
  });
}

const loadedScripts = new Map();
/** Carga un script clásico (CDN) una sola vez. */
export function loadScript(src) {
  if (!loadedScripts.has(src)) {
    loadedScripts.set(
      src,
      new Promise((resolve, reject) => {
        const s = document.createElement("script");
        s.src = src;
        s.async = true;
        s.onload = () => resolve();
        s.onerror = () => {
          loadedScripts.delete(src);
          reject(new Error(`No se pudo cargar ${src}`));
        };
        document.head.appendChild(s);
      }),
    );
  }
  return loadedScripts.get(src);
}

/** Descarga un CSV (separador ; y BOM UTF-8 para que Excel en español lo abra bien). */
export function downloadCsv(filename, rows) {
  const cell = (v) => {
    const s = v === null || v === undefined ? "" : String(v);
    return /[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = "﻿" + rows.map((r) => r.map(cell).join(";")).join("\r\n");
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** "YYYY-MM-DD" de una fecha en hora de Argentina (para inputs type=date). */
export function arDateKey(value = new Date()) {
  return new Date(new Date(value).getTime() - 3 * 3_600_000).toISOString().slice(0, 10);
}

/** Número con coma decimal para CSV en español. */
export const csvNumber = (n) => String(Math.round(Number(n ?? 0) * 100) / 100).replace(".", ",");

/** Boliches del usuario (dueño, personal o todos si es SUPER_ADMIN). */
export async function loadMyClubs() {
  const { clubs } = await api.get("/api/clubs/mine");
  return clubs;
}

/**
 * Evento por defecto para operar: el que está en curso (o abre en las próximas 6 h),
 * si no el próximo, y si no el último que pasó.
 */
export function pickOperatingEvent(events) {
  const now = Date.now();
  const live = events.find((e) => new Date(e.startsAt).getTime() - 6 * 3_600_000 <= now && new Date(e.endsAt).getTime() >= now);
  if (live) return live;
  const upcoming = events.filter((e) => new Date(e.startsAt).getTime() > now).sort((a, b) => new Date(a.startsAt) - new Date(b.startsAt));
  if (upcoming.length) return upcoming[0];
  return events.slice().sort((a, b) => new Date(b.startsAt) - new Date(a.startsAt))[0] ?? null;
}

/** Recuerda la selección de boliche/evento entre visitas. */
export const remember = {
  get: (key) => localStorage.getItem(`kluby.portal.${key}`),
  set: (key, value) => (value ? localStorage.setItem(`kluby.portal.${key}`, value) : localStorage.removeItem(`kluby.portal.${key}`)),
};
