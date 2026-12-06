// Cliente HTTP de Kluby: JWT en localStorage, errores JSON y redirección a login ante 401.
// La web y la API comparten origen (Vercel). Para apuntar a otra API se puede definir
// <meta name="kluby-api-base" content="https://..."> o localStorage["kluby.apiBase"].

const TOKEN_KEY = "kluby.token";
const USER_KEY = "kluby.user";

export const API_BASE = (
  document.querySelector('meta[name="kluby-api-base"]')?.content ||
  localStorage.getItem("kluby.apiBase") ||
  ""
).replace(/\/+$/, "");

export class ApiError extends Error {
  constructor(status, message, body) {
    super(message);
    this.status = status;
    this.body = body;
  }
}

// ───────────── Sesión ─────────────

export const getToken = () => localStorage.getItem(TOKEN_KEY);

export function getUser() {
  try {
    return JSON.parse(localStorage.getItem(USER_KEY) || "null");
  } catch {
    return null;
  }
}

export function setSession(token, user) {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  if (user) localStorage.setItem(USER_KEY, JSON.stringify(user));
}

export function clearSession() {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(USER_KEY);
}

/** Página de inicio según el rol. */
export function roleHome(role) {
  switch (role) {
    case "CLUB_ADMIN":
    case "SUPER_ADMIN":
      return "panel.html";
    case "STAFF":
      return "publi.html";
    case "PUERTA":
      return "staff.html";
    default:
      return "app.html";
  }
}

export function goToLogin(reason) {
  const next = location.pathname.split("/").pop() + location.search + location.hash;
  const params = new URLSearchParams({ next });
  if (reason) params.set("motivo", reason);
  location.href = `login.html?${params}`;
}

/** Exige sesión; si falta, manda a login y devuelve null. */
export function requireSession() {
  const token = getToken();
  const user = getUser();
  if (!token || !user) {
    goToLogin();
    return null;
  }
  return user;
}

export function logout() {
  clearSession();
  location.href = "login.html";
}

// ───────────── Fetch ─────────────

/**
 * @param {string} path ruta de la API, por ejemplo "/api/events"
 * @param {{ method?: string, body?: unknown, auth?: boolean, redirectOn401?: boolean, signal?: AbortSignal }} [options]
 */
export async function apiFetch(path, options = {}) {
  const { method = "GET", body, auth = true, redirectOn401 = true, signal } = options;
  const headers = { Accept: "application/json" };
  const token = getToken();
  if (auth && token) headers.Authorization = `Bearer ${token}`;
  const isForm = typeof FormData !== "undefined" && body instanceof FormData;
  if (body !== undefined && !isForm) headers["Content-Type"] = "application/json";

  let response;
  try {
    response = await fetch(API_BASE + path, {
      method,
      headers,
      body: body === undefined ? undefined : isForm ? body : JSON.stringify(body),
      signal,
    });
  } catch (error) {
    if (error?.name === "AbortError") throw error;
    throw new ApiError(0, "No pudimos conectarnos con Kluby. Revisá tu conexión.", null);
  }

  const text = await response.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = { message: text };
    }
  }

  if (response.status === 401 && auth && token && redirectOn401) {
    clearSession();
    goToLogin("sesion");
    throw new ApiError(401, data?.message || "Tu sesión expiró", data);
  }
  if (!response.ok) {
    throw new ApiError(response.status, data?.message || `Error ${response.status}`, data);
  }
  return data;
}

export const api = {
  get: (path, opts) => apiFetch(path, { ...opts, method: "GET" }),
  post: (path, body, opts) => apiFetch(path, { ...opts, method: "POST", body: body ?? {} }),
  patch: (path, body, opts) => apiFetch(path, { ...opts, method: "PATCH", body: body ?? {} }),
  del: (path, opts) => apiFetch(path, { ...opts, method: "DELETE" }),
};

/** Sube una imagen (data URL) a /api/assets y devuelve la URL servible. */
export async function uploadImage(dataUrl) {
  const { asset } = await api.post("/api/assets", { data: dataUrl });
  return asset.url;
}

/** URL absoluta para un asset o imagen guardada (soporta /api/assets/:id y URLs externas). */
export function assetSrc(url) {
  if (!url) return "";
  return url.startsWith("/api/") ? API_BASE + url : url;
}

/** Refresca el usuario guardado con /api/users/me. */
export async function refreshMe() {
  const data = await api.get("/api/users/me");
  setSession(null, data.user);
  return data;
}
