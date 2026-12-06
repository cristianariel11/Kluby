// Vista de exploración de noches y boliches: filtros por zona, fechas, género y mesas libres.
// La usan explorar.html (público) y app.html (cliente logueado).
import { api, assetSrc } from "./kluby-api.js";
import { $, $$, debounce, emptyState, escapeHtml, formatARS, formatDay, initials, openLightbox, skeleton, ZONES } from "./kluby-ui.js";

const DAY = 86_400_000;

/** "YYYY-MM-DD" de hoy en Argentina (UTC-3). */
export function arTodayKey(offsetDays = 0) {
  return new Date(Date.now() - 3 * 3_600_000 + offsetDays * DAY).toISOString().slice(0, 10);
}

/** Viernes a domingo de este fin de semana (si hoy es vie-dom, arranca hoy). */
export function weekendRange() {
  const weekday = new Date(`${arTodayKey()}T12:00:00Z`).getUTCDay(); // 0 domingo … 6 sábado
  if (weekday === 0) return { from: arTodayKey(), to: arTodayKey() };
  if (weekday >= 5) return { from: arTodayKey(), to: arTodayKey(7 - weekday) };
  return { from: arTodayKey(5 - weekday), to: arTodayKey(7 - weekday) };
}

export function flyerThumb(event) {
  if (event.flyerImageUrl) {
    return `<button class="flyer-thumb" data-flyer="${escapeHtml(assetSrc(event.flyerImageUrl))}" data-flyer-alt="${escapeHtml(event.name)}" aria-label="Ver flyer de ${escapeHtml(event.name)}">
      <img src="${escapeHtml(assetSrc(event.flyerImageUrl))}" alt="" loading="lazy" /></button>`;
  }
  return `<div class="flyer-thumb"><span class="flyer-placeholder">${escapeHtml(initials(event.club?.name ?? event.name))}</span><span>${escapeHtml(event.genre ?? "")}</span></div>`;
}

export function clubLogo(club) {
  return club.logoUrl
    ? `<img class="club-logo" src="${escapeHtml(assetSrc(club.logoUrl))}" alt="" loading="lazy" />`
    : `<span class="club-logo">${escapeHtml(initials(club.name))}</span>`;
}

/** Delegación de clics en "Ver flyer" dentro de un contenedor. */
export function bindFlyerLightbox(root) {
  root.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-flyer]");
    if (!btn) return;
    e.preventDefault();
    openLightbox(btn.dataset.flyer, btn.dataset.flyerAlt);
  });
}

export function eventCard(event, { reserveLabel = "Reservar" } = {}) {
  const soldOut = event.tablesCount > 0 && event.availableTables === 0;
  return `
    <article class="card event-card">
      ${flyerThumb(event)}
      <div>
        <div class="row-between">
          <span class="badge badge-violet">${escapeHtml(event.genre)}</span>
          ${
            event.tablesCount
              ? soldOut
                ? '<span class="badge badge-danger">Agotado</span>'
                : `<span class="badge badge-success">${event.availableTables} mesas libres</span>`
              : '<span class="badge badge-muted">Sin mapa</span>'
          }
        </div>
        <h3 style="margin-top:8px">${escapeHtml(event.name)}</h3>
        <div class="meta">
          <span>📍 ${escapeHtml(event.club.name)} · ${escapeHtml(ZONES[event.club.zone] ?? event.club.zone)}</span>
          <span>📅 ${escapeHtml(formatDay(event.date))} · ${escapeHtml(event.startTime)} a ${escapeHtml(event.endTime)}</span>
        </div>
        <div class="row-between">
          <span>${event.minPrice ? `desde <span class="price">${formatARS(event.minPrice)}</span>` : ""}</span>
          <div class="row">
            ${event.flyerImageUrl ? `<button class="btn btn-ghost btn-sm" data-flyer="${escapeHtml(assetSrc(event.flyerImageUrl))}" data-flyer-alt="${escapeHtml(event.name)}">Ver flyer</button>` : ""}
            <button class="btn btn-primary btn-sm" data-reserve-event="${event.id}" data-club="${event.club.id}" ${soldOut ? "disabled" : ""}>${reserveLabel}</button>
          </div>
        </div>
      </div>
    </article>`;
}

/**
 * Monta el explorador dentro de `root`.
 * @param {HTMLElement} root
 * @param {{ onReserveEvent: (eventId: string, clubId: string) => void, onReserveClub: (clubId: string) => void }} handlers
 */
export function mountExplorer(root, handlers) {
  const state = { mode: "events", zone: "", from: arTodayKey(), to: "", genre: "", onlyAvailable: false, preset: "all" };
  let genres = new Set();

  root.innerHTML = `
    <div class="segmented" style="margin-bottom:14px">
      <button data-mode="events" class="is-active">Noches</button>
      <button data-mode="clubs">Boliches</button>
    </div>
    <div class="filters">
      <div class="chips" data-zones>
        <button class="chip is-active" data-zone="">Todas</button>
        ${Object.entries(ZONES).map(([k, v]) => `<button class="chip" data-zone="${k}">${v}</button>`).join("")}
      </div>
      <div class="chips full" data-presets>
        <button class="chip is-active" data-preset="all">Próximas</button>
        <button class="chip" data-preset="today">Hoy</button>
        <button class="chip" data-preset="weekend">Este fin de semana</button>
        <button class="chip" data-preset="30">Próximos 30 días</button>
      </div>
      <div class="row-dates" data-events-only>
        <label class="field"><span>Desde</span><input type="date" name="from" /></label>
        <label class="field"><span>Hasta</span><input type="date" name="to" /></label>
      </div>
      <label class="field" data-events-only><span>Género musical</span>
        <select name="genre"><option value="">Todos</option></select>
      </label>
      <label class="check" data-events-only style="align-self:center"><input type="checkbox" name="onlyAvailable" /> Solo con mesas libres</label>
    </div>
    <div data-results></div>`;

  const results = $("[data-results]", root);
  const fromInput = $('input[name="from"]', root);
  const toInput = $('input[name="to"]', root);
  const genreSelect = $('select[name="genre"]', root);
  fromInput.value = state.from;
  fromInput.min = arTodayKey();
  toInput.min = arTodayKey();

  const setActive = (selector, attr, value) => $$(selector, root).forEach((b) => b.classList.toggle("is-active", b.dataset[attr] === value));

  async function load() {
    results.innerHTML = skeleton(3);
    try {
      if (state.mode === "clubs") {
        const qs = new URLSearchParams(state.zone ? { zone: state.zone } : {});
        const { clubs } = await api.get(`/api/clubs?${qs}`, { auth: false });
        results.innerHTML = clubs.length
          ? `<div class="grid grid-2">${clubs
              .map(
                (c) => `
            <article class="card">
              <div class="row">${clubLogo(c)}<div><h3>${escapeHtml(c.name)}</h3><span class="muted small">${escapeHtml(ZONES[c.zone] ?? c.zone)} · ${escapeHtml(c.address)}</span></div></div>
              <p class="muted small" style="margin-top:10px">${escapeHtml(c.description.slice(0, 140))}${c.description.length > 140 ? "…" : ""}</p>
              <div class="row-between">
                <span class="badge badge-violet">${c.upcomingEvents} noches próximas</span>
                <div class="row">
                  <a class="btn btn-ghost btn-sm" href="boliche.html?id=${c.id}">Ver boliche</a>
                  <button class="btn btn-primary btn-sm" data-reserve-club="${c.id}">Reservar</button>
                </div>
              </div>
            </article>`,
              )
              .join("")}</div>`
          : emptyState("No hay boliches en esta zona", "Probá con otra zona.");
        return;
      }

      const qs = new URLSearchParams();
      if (state.zone) qs.set("zone", state.zone);
      if (state.from) qs.set("from", state.from);
      if (state.to) qs.set("to", state.to);
      if (state.genre) qs.set("genre", state.genre);
      const { events } = await api.get(`/api/events?${qs}`, { auth: false });
      events.forEach((e) => genres.add(e.genre));
      const current = genreSelect.value;
      genreSelect.innerHTML = `<option value="">Todos</option>${[...genres].sort().map((g) => `<option ${g === current ? "selected" : ""}>${escapeHtml(g)}</option>`).join("")}`;
      const list = state.onlyAvailable ? events.filter((e) => e.availableTables > 0) : events;
      results.innerHTML = list.length
        ? `<div class="grid grid-2">${list.map((e) => eventCard(e)).join("")}</div>`
        : emptyState("No encontramos noches con esos filtros", "Probá con otras fechas o zona.");
    } catch (error) {
      results.innerHTML = emptyState("No pudimos cargar la información", error.message);
    }
  }

  const reload = debounce(load, 250);

  root.addEventListener("click", (e) => {
    const modeBtn = e.target.closest("[data-mode]");
    if (modeBtn) {
      state.mode = modeBtn.dataset.mode;
      setActive("[data-mode]", "mode", state.mode);
      $$("[data-events-only], [data-presets]", root).forEach((el) => (el.hidden = state.mode !== "events"));
      return load();
    }
    const zoneBtn = e.target.closest("[data-zone]");
    if (zoneBtn) {
      state.zone = zoneBtn.dataset.zone;
      setActive("[data-zone]", "zone", state.zone);
      return load();
    }
    const presetBtn = e.target.closest("[data-preset]");
    if (presetBtn) {
      state.preset = presetBtn.dataset.preset;
      setActive("[data-preset]", "preset", state.preset);
      if (state.preset === "all") Object.assign(state, { from: arTodayKey(), to: "" });
      if (state.preset === "today") Object.assign(state, { from: arTodayKey(), to: arTodayKey() });
      if (state.preset === "weekend") Object.assign(state, weekendRange());
      if (state.preset === "30") Object.assign(state, { from: arTodayKey(), to: arTodayKey(30) });
      fromInput.value = state.from;
      toInput.value = state.to;
      return load();
    }
    const reserveEvent = e.target.closest("[data-reserve-event]");
    if (reserveEvent) return handlers.onReserveEvent(reserveEvent.dataset.reserveEvent, reserveEvent.dataset.club);
    const reserveClub = e.target.closest("[data-reserve-club]");
    if (reserveClub) return handlers.onReserveClub(reserveClub.dataset.reserveClub);
  });

  bindFlyerLightbox(root);

  fromInput.addEventListener("change", () => {
    state.from = fromInput.value || arTodayKey();
    state.preset = "";
    setActive("[data-preset]", "preset", "");
    reload();
  });
  toInput.addEventListener("change", () => {
    state.to = toInput.value;
    state.preset = "";
    setActive("[data-preset]", "preset", "");
    reload();
  });
  genreSelect.addEventListener("change", () => {
    state.genre = genreSelect.value;
    reload();
  });
  $('input[name="onlyAvailable"]', root).addEventListener("change", (e) => {
    state.onlyAvailable = e.target.checked;
    load();
  });

  load();
  return { reload: load };
}
