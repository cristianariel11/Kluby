// Helpers de interfaz compartidos: toasts, formato, QR, modales, lightbox y recortador de imágenes.
import { qrSvg } from "./kluby-qr.js";

// ───────────── DOM y formato ─────────────

export const $ = (selector, root = document) => root.querySelector(selector);
export const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

const ESCAPES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
export const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => ESCAPES[c]);

/** "$ 150.000" */
export function formatARS(value) {
  const n = Number(value ?? 0);
  const rounded = Math.round(n * 100) / 100;
  const hasCents = Math.abs(rounded % 1) > 0.001;
  return `$ ${rounded.toLocaleString("es-AR", { minimumFractionDigits: hasCents ? 2 : 0, maximumFractionDigits: 2 })}`;
}

export const formatNumber = (value) => Number(value ?? 0).toLocaleString("es-AR");

const TZ = "America/Argentina/Buenos_Aires";

/** "vie 12 dic" */
export function formatDay(value) {
  return new Date(value).toLocaleDateString("es-AR", { weekday: "short", day: "numeric", month: "short", timeZone: TZ });
}

/** "viernes 12 de diciembre" */
export function formatLongDay(value) {
  return new Date(value).toLocaleDateString("es-AR", { weekday: "long", day: "numeric", month: "long", timeZone: TZ });
}

export function formatDateTime(value) {
  return new Date(value).toLocaleString("es-AR", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: TZ });
}

export function timeAgo(value) {
  const diff = (Date.now() - new Date(value).getTime()) / 1000;
  if (diff < 60) return "recién";
  if (diff < 3600) return `hace ${Math.floor(diff / 60)} min`;
  if (diff < 86400) return `hace ${Math.floor(diff / 3600)} h`;
  return formatDay(value);
}

export const ZONES = {
  CABA: "CABA",
  ZONA_NORTE: "Zona Norte",
  ZONA_SUR: "Zona Sur",
  ZONA_OESTE: "Zona Oeste",
  ZONA_ESTE: "Zona Este",
};

const STATUS = {
  PENDING_PAYMENT: ["Pago pendiente", "warning"],
  CONFIRMED: ["Confirmada", "success"],
  CHECKED_IN: ["Check-in", "violet"],
  COMPLETED: ["Completada", "gold"],
  CANCELLED: ["Cancelada", "danger"],
  EXPIRED: ["Vencida", "muted"],
  NO_SHOW: ["Ausente", "danger"],
  REQUESTED: ["Postulado", "warning"],
  ACCEPTED_PENDING_PAYMENT: ["Aceptado · falta pagar", "violet"],
  REJECTED: ["Rechazado", "danger"],
};

export function statusBadge(status) {
  const [label, tone] = STATUS[status] ?? [status, "muted"];
  return `<span class="badge badge-${tone}">${escapeHtml(label)}</span>`;
}

export function debounce(fn, wait = 300) {
  let timer;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), wait);
  };
}

/** Deshabilita el botón y muestra un spinner mientras corre la promesa. */
export async function withLoading(button, task) {
  if (!button) return task();
  const original = button.innerHTML;
  button.disabled = true;
  button.classList.add("is-loading");
  try {
    return await task();
  } finally {
    button.disabled = false;
    button.classList.remove("is-loading");
    button.innerHTML = original;
  }
}

// ───────────── Toasts ─────────────

function toastHost() {
  let host = document.getElementById("toast-host");
  if (!host) {
    host = document.createElement("div");
    host.id = "toast-host";
    host.className = "toast-host";
    host.setAttribute("aria-live", "polite");
    document.body.appendChild(host);
  }
  return host;
}

/** @param {"info"|"success"|"error"|"warning"} type */
export function toast(message, type = "info", ms = 3800) {
  const el = document.createElement("div");
  el.className = `toast toast-${type}`;
  el.textContent = message;
  toastHost().appendChild(el);
  requestAnimationFrame(() => el.classList.add("is-visible"));
  setTimeout(() => {
    el.classList.remove("is-visible");
    setTimeout(() => el.remove(), 300);
  }, ms);
}

export const toastError = (error) => toast(error?.message || "Algo salió mal", "error");

// ───────────── QR ─────────────

/** Dibuja un QR (SVG nativo, sin dependencias externas) dentro del elemento. */
export function renderQR(element, text, size = 240) {
  element.innerHTML = qrSvg(text, { size });
}

// ───────────── Modales ─────────────

let openModals = 0;

/**
 * Abre un modal. `content` puede ser HTML o un nodo.
 * @returns {{ el: HTMLElement, body: HTMLElement, close: () => void }}
 */
export function openModal({ title = "", content = "", size = "md", onClose, dismissible = true } = {}) {
  const overlay = document.createElement("div");
  overlay.className = "modal-overlay";
  overlay.innerHTML = `
    <div class="modal modal-${size}" role="dialog" aria-modal="true" aria-label="${escapeHtml(title)}">
      <header class="modal-header">
        <h3>${escapeHtml(title)}</h3>
        ${dismissible ? '<button class="icon-btn modal-close" aria-label="Cerrar">×</button>' : ""}
      </header>
      <div class="modal-body"></div>
    </div>`;
  const body = overlay.querySelector(".modal-body");
  if (typeof content === "string") body.innerHTML = content;
  else if (content) body.appendChild(content);

  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    document.removeEventListener("keydown", onKey);
    overlay.classList.remove("is-visible");
    setTimeout(() => overlay.remove(), 200);
    openModals = Math.max(0, openModals - 1);
    if (!openModals) document.body.classList.remove("no-scroll");
    onClose?.();
  };
  const onKey = (e) => {
    if (e.key === "Escape" && dismissible) close();
  };
  if (dismissible) {
    overlay.addEventListener("click", (e) => {
      if (e.target === overlay) close();
    });
    overlay.querySelector(".modal-close").addEventListener("click", close);
  }
  document.addEventListener("keydown", onKey);
  document.body.appendChild(overlay);
  document.body.classList.add("no-scroll");
  openModals++;
  requestAnimationFrame(() => overlay.classList.add("is-visible"));
  return { el: overlay, body, close };
}

/** Diálogo de confirmación. Resuelve true/false. */
export function confirmDialog({ title = "¿Confirmás?", message = "", confirmText = "Confirmar", cancelText = "Volver", danger = false } = {}) {
  return new Promise((resolve) => {
    let answered = false;
    const modal = openModal({
      title,
      size: "sm",
      content: `<div class="stack">${message}</div>
        <div class="modal-actions">
          <button class="btn btn-ghost" data-act="cancel">${escapeHtml(cancelText)}</button>
          <button class="btn ${danger ? "btn-danger" : "btn-primary"}" data-act="ok">${escapeHtml(confirmText)}</button>
        </div>`,
      onClose: () => {
        if (!answered) resolve(false);
      },
    });
    modal.body.addEventListener("click", (e) => {
      const act = e.target.closest("[data-act]")?.dataset.act;
      if (!act) return;
      answered = true;
      resolve(act === "ok");
      modal.close();
    });
  });
}

// ───────────── Lightbox ─────────────

/** Amplía una imagen. Cierra con ×, Escape o clic fuera. */
export function openLightbox(src, alt = "Flyer") {
  const overlay = document.createElement("div");
  overlay.className = "lightbox";
  overlay.innerHTML = `<button class="lightbox-close" aria-label="Cerrar">×</button><img alt="${escapeHtml(alt)}" />`;
  overlay.querySelector("img").src = src;
  const close = () => {
    document.removeEventListener("keydown", onKey);
    overlay.classList.remove("is-visible");
    setTimeout(() => overlay.remove(), 200);
    document.body.classList.remove("no-scroll");
  };
  const onKey = (e) => e.key === "Escape" && close();
  overlay.addEventListener("click", (e) => {
    if (e.target === overlay || e.target.classList.contains("lightbox-close")) close();
  });
  document.addEventListener("keydown", onKey);
  document.body.appendChild(overlay);
  document.body.classList.add("no-scroll");
  requestAnimationFrame(() => overlay.classList.add("is-visible"));
}

// ───────────── Recortador de imágenes ─────────────

export const ALLOWED_IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp"];

/**
 * Abre un selector de archivo + recortador en Canvas.
 * @param {{ aspect?: number, outputWidth?: number, title?: string }} options aspect = ancho/alto (1 para avatar/logo, 3/4 para flyer)
 * @returns {Promise<string|null>} data URL JPEG recortada, o null si se canceló
 */
export function openImageCropper({ aspect = 1, outputWidth = aspect >= 1 ? 600 : 900, title } = {}) {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ALLOWED_IMAGE_TYPES.join(",");
    input.addEventListener("change", () => {
      const file = input.files?.[0];
      if (!file) return resolve(null);
      if (!ALLOWED_IMAGE_TYPES.includes(file.type)) {
        toast("Formato no soportado: elegí una imagen PNG, JPG o WebP", "error");
        return resolve(null);
      }
      if (file.size > 15 * 1024 * 1024) {
        toast("La imagen es muy pesada (máximo 15 MB)", "error");
        return resolve(null);
      }
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => startCropper(img, url);
      img.onerror = () => {
        URL.revokeObjectURL(url);
        toast("No pudimos leer la imagen", "error");
        resolve(null);
      };
      img.src = url;
    });
    input.click();

    function startCropper(img, url) {
      const label = aspect === 1 ? "1:1" : aspect === 3 / 4 ? "3:4" : aspect.toFixed(2);
      let result = null;
      const modal = openModal({
        title: title || `Recortar imagen (${label})`,
        size: "md",
        content: `
          <div class="cropper">
            <div class="cropper-stage"><canvas></canvas></div>
            <label class="field">
              <span>Zoom</span>
              <input type="range" class="cropper-zoom" min="1" max="4" step="0.01" value="1" />
            </label>
            <p class="muted small">Arrastrá la imagen para encuadrarla.</p>
            <div class="modal-actions">
              <button class="btn btn-ghost" data-act="cancel">Cancelar</button>
              <button class="btn btn-primary" data-act="ok">Recortar y usar</button>
            </div>
          </div>`,
        onClose: () => {
          URL.revokeObjectURL(url);
          resolve(result);
        },
      });
      const canvas = modal.body.querySelector("canvas");
      const ctx = canvas.getContext("2d");
      const stage = modal.body.querySelector(".cropper-stage");
      const zoomInput = modal.body.querySelector(".cropper-zoom");

      const viewW = Math.min(stage.clientWidth || 360, 420);
      const viewH = Math.round(viewW / aspect);
      const dpr = window.devicePixelRatio || 1;
      canvas.width = viewW * dpr;
      canvas.height = viewH * dpr;
      canvas.style.width = `${viewW}px`;
      canvas.style.height = `${viewH}px`;

      const baseScale = Math.max(viewW / img.width, viewH / img.height);
      let zoom = 1;
      let offsetX = 0;
      let offsetY = 0;

      const clamp = () => {
        const w = img.width * baseScale * zoom;
        const h = img.height * baseScale * zoom;
        const maxX = (w - viewW) / 2;
        const maxY = (h - viewH) / 2;
        offsetX = Math.min(maxX, Math.max(-maxX, offsetX));
        offsetY = Math.min(maxY, Math.max(-maxY, offsetY));
      };

      const draw = () => {
        clamp();
        const scale = baseScale * zoom;
        const w = img.width * scale;
        const h = img.height * scale;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.fillStyle = "#000";
        ctx.fillRect(0, 0, viewW, viewH);
        ctx.drawImage(img, (viewW - w) / 2 + offsetX, (viewH - h) / 2 + offsetY, w, h);
        // Guías de tercios
        ctx.strokeStyle = "rgba(255,255,255,0.25)";
        ctx.lineWidth = 1;
        for (let i = 1; i < 3; i++) {
          ctx.beginPath();
          ctx.moveTo((viewW / 3) * i, 0);
          ctx.lineTo((viewW / 3) * i, viewH);
          ctx.moveTo(0, (viewH / 3) * i);
          ctx.lineTo(viewW, (viewH / 3) * i);
          ctx.stroke();
        }
      };

      let dragging = null;
      canvas.addEventListener("pointerdown", (e) => {
        dragging = { x: e.clientX, y: e.clientY, ox: offsetX, oy: offsetY };
        canvas.setPointerCapture(e.pointerId);
      });
      canvas.addEventListener("pointermove", (e) => {
        if (!dragging) return;
        offsetX = dragging.ox + (e.clientX - dragging.x);
        offsetY = dragging.oy + (e.clientY - dragging.y);
        draw();
      });
      const stop = () => (dragging = null);
      canvas.addEventListener("pointerup", stop);
      canvas.addEventListener("pointercancel", stop);
      canvas.addEventListener(
        "wheel",
        (e) => {
          e.preventDefault();
          zoom = Math.min(4, Math.max(1, zoom - e.deltaY * 0.0015));
          zoomInput.value = String(zoom);
          draw();
        },
        { passive: false },
      );
      zoomInput.addEventListener("input", () => {
        zoom = Number(zoomInput.value);
        draw();
      });

      modal.body.addEventListener("click", (e) => {
        const act = e.target.closest("[data-act]")?.dataset.act;
        if (act === "cancel") modal.close();
        if (act === "ok") {
          const outW = outputWidth;
          const outH = Math.round(outputWidth / aspect);
          const out = document.createElement("canvas");
          out.width = outW;
          out.height = outH;
          const octx = out.getContext("2d");
          const ratio = outW / viewW;
          const scale = baseScale * zoom * ratio;
          const w = img.width * scale;
          const h = img.height * scale;
          octx.fillStyle = "#000";
          octx.fillRect(0, 0, outW, outH);
          octx.imageSmoothingQuality = "high";
          octx.drawImage(img, (outW - w) / 2 + offsetX * ratio, (outH - h) / 2 + offsetY * ratio, w, h);
          result = out.toDataURL("image/jpeg", 0.88);
          modal.close();
        }
      });
      draw();
    }
  });
}

// ───────────── Varios ─────────────

/** Copia texto al portapapeles con feedback. */
export async function copyText(text, okMessage = "Copiado") {
  try {
    await navigator.clipboard.writeText(text);
    toast(okMessage, "success");
  } catch {
    toast(text, "info", 6000);
  }
}

export function emptyState(title, text = "", action = "") {
  return `<div class="empty"><div class="empty-icon">✦</div><h4>${escapeHtml(title)}</h4>${text ? `<p class="muted">${escapeHtml(text)}</p>` : ""}${action}</div>`;
}

export const skeleton = (n = 3) => `<div class="grid">${'<div class="card skeleton"></div>'.repeat(n)}</div>`;

/** Inicial(es) para avatar sin foto. */
export const initials = (name = "") =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0].toUpperCase())
    .join("");
