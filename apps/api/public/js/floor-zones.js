// Sectores del mapa de mesas (PISTA, BARRA, DJ...) y plantillas listas para usar.
// Lo usan el diseñador del panel (editable) y el mapa del cliente (solo lectura).
// Coordenadas en % del lienzo: x, y = esquina superior izquierda; w, h = ancho y alto.

import { escapeHtml } from "./kluby-ui.js";

export const MAX_ZONES_PER_FLOOR = 30;
export const MIN_ZONE_SIZE = 4;

export const ZONE_KINDS = {
  PISTA: { label: "Pista", color: "#8b5cf6", icon: "🪩" },
  BARRA: { label: "Barra", color: "#e8b85c", icon: "🍸" },
  DJ: { label: "DJ", color: "#ec4899", icon: "🎧" },
  ESCENARIO: { label: "Escenario", color: "#f43f5e", icon: "🎤" },
  ENTRADA: { label: "Entrada", color: "#22c55e", icon: "🚪" },
  BANOS: { label: "Baños", color: "#38bdf8", icon: "🚻" },
  VIP: { label: "VIP", color: "#f6d58e", icon: "⭐" },
  FUMADORES: { label: "Fumadores", color: "#94a3b8", icon: "🚬" },
  GUARDARROPA: { label: "Guardarropa", color: "#14b8a6", icon: "🧥" },
  OTRO: { label: "Sector", color: "#a78bfa", icon: "▫️" },
};

const z = (kind, x, y, w, h, name = ZONE_KINDS[kind].label) => ({ kind, name, x, y, w, h });
const t = (label, capacity, posX, posY) => ({ label, capacity, posX, posY });

export const FLOOR_TEMPLATES = [
  {
    id: "pista-central",
    name: "Pista central",
    description: "Pista al medio, DJ arriba, barra a un costado; entrada y baños abajo.",
    zones: [z("DJ", 40, 3, 20, 10), z("PISTA", 28, 18, 44, 40), z("BARRA", 80, 18, 16, 46), z("ENTRADA", 40, 88, 20, 10), z("BANOS", 4, 86, 16, 12)],
    tables: [t("M1", 6, 12, 22), t("M2", 6, 12, 42), t("M3", 6, 12, 62), t("M4", 8, 34, 72), t("M5", 8, 50, 72), t("M6", 8, 66, 72)],
  },
  {
    id: "barra-fondo",
    name: "Salón con barra al fondo",
    description: "Barra a lo ancho del fondo, pista adelante y DJ en una esquina.",
    zones: [z("BARRA", 10, 3, 80, 12), z("DJ", 80, 22, 16, 14), z("PISTA", 22, 22, 52, 36), z("ENTRADA", 40, 88, 20, 10), z("BANOS", 80, 86, 16, 12)],
    tables: [t("M1", 6, 10, 30), t("M2", 6, 10, 50), t("M3", 6, 10, 70), t("M4", 8, 32, 72), t("M5", 8, 50, 72), t("M6", 8, 68, 72), t("M7", 6, 88, 55)],
  },
  {
    id: "terraza-vip",
    name: "Terraza / VIP",
    description: "Sector VIP con mesas, barra chica, zona de fumadores y entrada.",
    zones: [z("VIP", 6, 8, 54, 50), z("BARRA", 66, 8, 28, 12), z("FUMADORES", 66, 60, 28, 26), z("ENTRADA", 6, 88, 20, 10)],
    tables: [t("V1", 10, 18, 22), t("V2", 10, 33, 22), t("V3", 10, 48, 22), t("V4", 12, 18, 44), t("V5", 12, 33, 44), t("V6", 12, 48, 44)],
  },
];

export const newZoneId = () => `z${crypto.randomUUID().slice(0, 8)}`;

const round1 = (n) => Math.round(n * 10) / 10;

/** Devuelve el sector con tamaño mínimo y siempre dentro del lienzo, redondeado a 0,1. */
export function clampZone(zone) {
  const w = round1(Math.min(100, Math.max(MIN_ZONE_SIZE, Number(zone.w) || MIN_ZONE_SIZE)));
  const h = round1(Math.min(100, Math.max(MIN_ZONE_SIZE, Number(zone.h) || MIN_ZONE_SIZE)));
  const x = round1(Math.min(100 - w, Math.max(0, Number(zone.x) || 0)));
  const y = round1(Math.min(100 - h, Math.max(0, Number(zone.y) || 0)));
  return { ...zone, x, y, w, h };
}

/** HTML de los sectores de un piso. `interactive` agrega selección y tirador (diseñador). */
export function zonesHtml(zones, { selectedId = null, interactive = false } = {}) {
  return (zones ?? [])
    .map((zone) => {
      const kind = ZONE_KINDS[zone.kind] ?? ZONE_KINDS.OTRO;
      const selected = interactive && zone.id === selectedId;
      return `<div class="map-zone${selected ? " is-selected" : ""}" data-zone="${escapeHtml(zone.id ?? "")}" style="left:${zone.x}%;top:${zone.y}%;width:${zone.w}%;height:${zone.h}%;--zone-color:${kind.color}"${interactive ? ` role="button" aria-label="Sector ${escapeHtml(zone.name)}"` : ' aria-hidden="true"'}><span class="map-zone-name">${escapeHtml(zone.name)}</span>${selected ? '<span class="map-zone-handle" data-zone-handle aria-label="Cambiar tamaño"></span>' : ""}</div>`;
    })
    .join("");
}
