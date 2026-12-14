// Panel B2B del dueño de boliche y del SUPER_ADMIN.
// Pestañas: En vivo, Boliches, Eventos y mesas (diseñador 2D + carta), Equipo, Facturación y Estadísticas (Premium).
import { api, assetSrc, uploadImage } from "./kluby-api.js";
import {
  $,
  $$,
  confirmDialog,
  copyText,
  debounce,
  emptyState,
  escapeHtml,
  formatARS,
  formatDateTime,
  formatDay,
  formatNumber,
  initials,
  openImageCropper,
  openLightbox,
  openModal,
  skeleton,
  statusBadge,
  toast,
  toastError,
  withLoading,
  ZONES,
} from "./kluby-ui.js";
import { clampZone, FLOOR_TEMPLATES, MAX_ZONES_PER_FLOOR, newZoneId, ZONE_KINDS, zonesHtml } from "./floor-zones.js";
import { arDateKey, csvNumber, downloadCsv, guardPage, loadMyClubs, loadScript, pickOperatingEvent, remember, renderUserMenu } from "./portal.js";

const CHART_JS = "https://cdn.jsdelivr.net/npm/chart.js@4.4.7/dist/chart.umd.min.js";
const MAX_FLOORS = 3;
const TABS = ["live", "clubs", "events", "team", "billing", "stats"];
const MONTHS = ["Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio", "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre"];
const PAYMENT_TYPE = { DEPOSIT: "Seña", FULL: "Pago total", GUEST_SHARE: "Parte de invitado", CONSUMPTION: "Consumo", REFUND: "Reintegro" };
/** En Mesa Abierta el pago "FULL" del anfitrión es solo su parte proporcional. */
const paymentLabel = (p) => (p.type === "FULL" && p.reservationMode === "OPEN_TABLE" ? "Parte del anfitrión" : (PAYMENT_TYPE[p.type] ?? p.type));
const ROLE_LABEL = { CLIENT: "Cliente", CLUB_ADMIN: "Dueño", STAFF: "Publi / RRPP", PUERTA: "Puerta", SUPER_ADMIN: "Super admin" };
const GENRES = ["Electrónica", "Techno", "House", "Reggaetón", "Cachengue", "Cumbia", "Pop", "Rock", "Hip Hop", "Latino"];

const state = {
  user: null,
  clubs: [],
  club: null,
  tab: "live",
  plans: null,
  timers: [],
  charts: [],
  /** Devuelve true si hay cambios sin guardar (diseñador de mesas). */
  hasUnsaved: () => false,
};

const isSuper = () => state.user?.role === "SUPER_ADMIN";
const isPremium = () => state.club?.plan === "PREMIUM";
const canSeeStats = () => isSuper() || isPremium();

// ═════════════════════════════ Utilidades ═════════════════════════════

function freshContainer(selector) {
  const old = $(selector);
  const fresh = old.cloneNode(false);
  old.replaceWith(fresh);
  return fresh;
}

function clearTabResources() {
  state.timers.forEach(clearInterval);
  state.timers = [];
  state.charts.forEach((c) => c.destroy());
  state.charts = [];
  state.hasUnsaved = () => false;
}

async function confirmDiscard() {
  if (!state.hasUnsaved()) return true;
  return confirmDialog({
    title: "Cambios sin guardar",
    message: "<p>Hay cambios en el mapa de mesas que no guardaste. ¿Querés descartarlos?</p>",
    confirmText: "Descartar",
    cancelText: "Seguir editando",
    danger: true,
  });
}

window.addEventListener("beforeunload", (e) => {
  if (state.hasUnsaved()) {
    e.preventDefault();
    e.returnValue = "";
  }
});

const inviteLink = (code) => new URL(`login.html?invitacion=${encodeURIComponent(code)}`, location.href).href;
const pct = (n) => `${Number(n ?? 0).toLocaleString("es-AR", { maximumFractionDigits: 1 })}%`;

function kpi(label, value, { hint = "", tone = "" } = {}) {
  return `<div class="kpi ${tone ? `is-${tone}` : ""}"><span class="kpi-label">${escapeHtml(label)}</span><span class="kpi-value">${value}</span>${hint ? `<span class="kpi-hint">${hint}</span>` : ""}</div>`;
}

function avatarHtml(u) {
  return u?.profileImageUrl ? `<img class="avatar" src="${escapeHtml(assetSrc(u.profileImageUrl))}" alt="" />` : `<span class="avatar">${escapeHtml(initials(u?.fullName ?? "?"))}</span>`;
}

function clubLogoHtml(club, size = "") {
  return club?.logoUrl
    ? `<img class="club-logo ${size}" src="${escapeHtml(assetSrc(club.logoUrl))}" alt="" />`
    : `<span class="club-logo ${size}">${escapeHtml(initials(club?.name ?? "K"))}</span>`;
}

function noClubState(root) {
  root.innerHTML = emptyState(
    "Todavía no tenés un boliche",
    "Creá tu boliche para publicar eventos, diseñar el mapa de mesas y empezar a vender.",
    '<button class="btn btn-primary" data-go-tab="clubs">Crear mi boliche</button>',
  );
}

document.addEventListener("click", (e) => {
  const go = e.target.closest("[data-go-tab]");
  if (go) setTab(go.dataset.goTab);
  const up = e.target.closest("[data-upgrade]");
  if (up) openUpgrade();
});

// ═════════════════════════════ Header, boliches y pestañas ═════════════════════════════

function renderHeader() {
  const select = $("#club-select");
  const badge = $("#plan-badge");
  const upgrade = $("#upgrade-btn");
  select.hidden = !state.clubs.length;
  select.innerHTML = state.clubs
    .map(
      (c) =>
        `<option value="${c.id}" ${c.id === state.club?.id ? "selected" : ""}>${escapeHtml(c.name)}${isSuper() && c.owner ? ` · ${escapeHtml(c.owner.fullName)}` : ""}${c.isActive ? "" : " (de baja)"}</option>`,
    )
    .join("");
  badge.hidden = !state.club;
  if (state.club) {
    badge.textContent = isPremium() ? "★ PLAN PREMIUM" : "PLAN BÁSICO";
    badge.classList.toggle("is-premium", isPremium());
  }
  upgrade.hidden = !state.club || isPremium();
  $$("#tabs [data-tab]").forEach((b) => {
    b.classList.toggle("is-active", b.dataset.tab === state.tab);
    const locked = b.dataset.tab === "stats" && state.club && !canSeeStats();
    b.querySelector(".lock")?.remove();
    if (locked) b.insertAdjacentHTML("beforeend", '<span class="lock">🔒</span>');
  });
  $("#panel-banner").innerHTML = isSuper()
    ? `<div class="alert alert-info" style="margin-bottom:14px">Modo <strong>Super admin</strong>: ves y gestionás los boliches de todos los dueños de la plataforma${state.club?.owner ? ` · Dueño de este boliche: <strong>${escapeHtml(state.club.owner.fullName)}</strong> (${escapeHtml(state.club.owner.email)})` : ""}.</div>`
    : "";
}

async function reloadClubs(selectId) {
  state.clubs = await loadMyClubs();
  state.club = state.clubs.find((c) => c.id === selectId) ?? state.clubs.find((c) => c.isActive) ?? state.clubs[0] ?? null;
  remember.set("club", state.club?.id);
  renderHeader();
}

$("#club-select").addEventListener("change", async (e) => {
  if (!(await confirmDiscard())) {
    e.target.value = state.club.id;
    return;
  }
  state.club = state.clubs.find((c) => c.id === e.target.value) ?? null;
  remember.set("club", state.club?.id);
  renderHeader();
  renderTab();
});

$("#tabs").addEventListener("click", (e) => {
  const b = e.target.closest("[data-tab]");
  if (b) setTab(b.dataset.tab);
});

$("#upgrade-btn").addEventListener("click", openUpgrade);

async function setTab(tab) {
  if (tab === state.tab && location.hash === `#${tab}`) return renderTab();
  if (!(await confirmDiscard())) return;
  state.hasUnsaved = () => false;
  location.hash = tab;
}

window.addEventListener("hashchange", () => {
  const tab = location.hash.slice(1);
  state.tab = TABS.includes(tab) ? tab : "live";
  renderHeader();
  renderTab();
});

function renderTab() {
  clearTabResources();
  const root = freshContainer("#tab-content");
  root.innerHTML = skeleton(2);
  const tasks = { live: renderLive, clubs: renderClubs, events: renderEvents, team: renderTeam, billing: renderBilling, stats: renderStats };
  if (!state.club && state.tab !== "clubs") return noClubState(root);
  Promise.resolve(tasks[state.tab](root)).catch((error) => {
    root.innerHTML = emptyState("No pudimos cargar esta sección", error.message);
  });
}

// ═════════════════════════════ Upgrade a Premium ═════════════════════════════

function openUpgrade() {
  if (!state.club || isPremium()) return;
  const plans = state.plans?.plans ?? [];
  const basic = plans.find((p) => p.id === "BASIC") ?? { commissionPercent: 4 };
  const premium = plans.find((p) => p.id === "PREMIUM") ?? { commissionPercent: 2, monthlyFeeArs: 29900, features: [] };
  const modal = openModal({
    title: "Activar Plan Premium",
    content: `
      <p>Pasá <strong>${escapeHtml(state.club.name)}</strong> a Premium y desbloqueá las estadísticas BI al instante.</p>
      <div class="grid grid-2" style="margin:14px 0">
        <div class="card"><span class="plan-badge">PLAN BÁSICO</span><p style="margin:10px 0 0">Comisión <strong>${basic.commissionPercent}%</strong> por reserva</p><p class="muted small">Sin costo fijo</p></div>
        <div class="card card-glow"><span class="plan-badge is-premium">★ PLAN PREMIUM</span><p style="margin:10px 0 0">Comisión <strong class="gold">${premium.commissionPercent}%</strong> por reserva</p><p class="small"><span class="price">${formatARS(premium.monthlyFeeArs)}</span> ARS / mes</p></div>
      </div>
      <ul class="small">${(premium.features ?? []).map((f) => `<li>${escapeHtml(f)}</li>`).join("")}</ul>
      <p class="tiny muted">La nueva comisión se aplica a los cobros desde la activación. Los cobros anteriores conservan la tasa con la que se hicieron.</p>
      <div class="modal-actions">
        <button class="btn btn-ghost" data-act="cancel">Ahora no</button>
        <button class="btn btn-gold" data-act="ok">★ Activar Premium</button>
      </div>`,
  });
  modal.body.addEventListener("click", async (e) => {
    const act = e.target.closest("[data-act]")?.dataset.act;
    if (act === "cancel") return modal.close();
    if (act !== "ok") return;
    await withLoading(e.target.closest("button"), async () => {
      try {
        const { club, commissionPercent } = await api.post(`/api/clubs/${state.club.id}/upgrade-plan`, { plan: "PREMIUM" });
        Object.assign(state.club, { plan: club.plan });
        modal.close();
        toast(`¡Plan Premium activado! Tu comisión ahora es del ${commissionPercent ?? premium.commissionPercent}%.`, "success", 6000);
        renderHeader();
        if (state.tab === "stats") renderTab();
        else setTab("stats");
      } catch (error) {
        toastError(error);
      }
    });
  });
}

// ═════════════════════════════ 1. En vivo ═════════════════════════════

const LIVE_FILTERS = [
  ["ALL", "Todas"],
  ["PENDING_PAYMENT", "Pago pendiente"],
  ["CONFIRMED", "Confirmadas"],
  ["CHECKED_IN", "Check-in"],
  ["COMPLETED", "Completadas"],
];

async function renderLive(root) {
  const { events } = await api.get(`/api/clubs/${state.club.id}/events`);
  if (!events.length) {
    root.innerHTML = emptyState("Todavía no hay eventos", "Creá tu primer evento para ver las reservas en vivo.", '<button class="btn btn-primary" data-go-tab="events">Crear evento</button>');
    return;
  }
  const sorted = events.slice().sort((a, b) => new Date(b.startsAt) - new Date(a.startsAt));
  const savedId = remember.get(`live-event-${state.club.id}`);
  let eventId = sorted.some((e) => e.id === savedId) ? savedId : pickOperatingEvent(sorted)?.id;
  let filter = "ALL";
  let rows = [];

  root.innerHTML = `
    <div class="toolbar">
      <label class="field grow"><span>Evento</span>
        <select class="select" data-event>${sorted
          .map((e) => `<option value="${e.id}" ${e.id === eventId ? "selected" : ""}>${escapeHtml(formatDay(e.date))} · ${escapeHtml(e.name)}${e.isPublished ? "" : " (no publicado)"}</option>`)
          .join("")}</select>
      </label>
      <button class="btn btn-ghost btn-sm" data-refresh>↻ Actualizar</button>
    </div>
    <div class="chips" data-filters style="margin-bottom:14px">${LIVE_FILTERS.map(([k, v]) => `<button class="chip ${k === filter ? "is-active" : ""}" data-filter="${k}">${v} <span class="muted" data-count="${k}"></span></button>`).join("")}</div>
    <div class="kpis" data-kpis></div>
    <div data-list>${skeleton(1)}</div>
    <p class="tiny muted" data-updated style="margin-top:8px"></p>`;

  const draw = () => {
    const counts = Object.fromEntries(LIVE_FILTERS.map(([k]) => [k, k === "ALL" ? rows.length : rows.filter((r) => r.status === k).length]));
    $$("[data-count]", root).forEach((el) => (el.textContent = counts[el.dataset.count] ? `(${counts[el.dataset.count]})` : ""));
    const collected = rows.reduce((acc, r) => acc + Number(r.amountPaid) - Number(r.amountRefunded), 0);
    const seated = rows.filter((r) => ["CHECKED_IN", "COMPLETED"].includes(r.status)).length;
    const sold = rows.filter((r) => ["CONFIRMED", "CHECKED_IN", "COMPLETED"].includes(r.status)).length;
    $("[data-kpis]", root).innerHTML =
      kpi("Mesas vendidas", formatNumber(sold), { tone: "violet" }) +
      kpi("Pago pendiente", formatNumber(counts.PENDING_PAYMENT), { tone: counts.PENDING_PAYMENT ? "gold" : "" }) +
      kpi("Ingresaron", `${formatNumber(seated)} / ${formatNumber(sold)}`, { tone: "green" }) +
      kpi("Cobrado", formatARS(collected), { tone: "gold", hint: "Neto de reintegros" });

    const list = filter === "ALL" ? rows : rows.filter((r) => r.status === filter);
    $("[data-list]", root).innerHTML = list.length
      ? `<div class="table-wrap"><table class="data-table">
          <thead><tr><th>Mesa</th><th>Piso</th><th>Anfitrión</th><th>Modo</th><th class="num">Pagado</th><th class="num">Total</th><th>Estado</th><th>Ingreso</th></tr></thead>
          <tbody>${list
            .map(
              (r) => `<tr>
                <td><strong>${escapeHtml(r.table.label)}</strong><div class="tiny muted">${r.table.capacity} personas</div></td>
                <td>${escapeHtml(r.table.floor?.name ?? "—")}</td>
                <td><div class="row" style="gap:8px;flex-wrap:nowrap">${avatarHtml(r.user)}<div><strong>${escapeHtml(r.user.fullName)}</strong>${r.user.phone ? `<div class="tiny"><a href="tel:${escapeHtml(r.user.phone)}">${escapeHtml(r.user.phone)}</a></div>` : ""}</div></div></td>
                <td>${r.mode === "OPEN_TABLE" ? `<span class="badge badge-violet">Mesa Abierta</span><div class="tiny muted">${r.guests.length}/${r.maxGuests} invitados</div>` : '<span class="badge badge-muted">Estándar</span>'}</td>
                <td class="num"><span class="price">${formatARS(r.amountPaid)}</span>${Number(r.amountRefunded) ? `<div class="tiny muted">− ${formatARS(r.amountRefunded)} reint.</div>` : ""}</td>
                <td class="num">${formatARS(r.totalAmount)}</td>
                <td>${statusBadge(r.status)}</td>
                <td class="small">${r.checkedInAt ? formatDateTime(r.checkedInAt) : "—"}</td>
              </tr>`,
            )
            .join("")}</tbody></table></div>`
      : emptyState(filter === "ALL" ? "Sin reservas para este evento" : "No hay reservas en este estado", "Se actualiza solo cada 20 segundos.");
  };

  const load = async () => {
    try {
      const data = await api.get(`/api/events/${eventId}/reservations`);
      rows = data.reservations;
      draw();
      $("[data-updated]", root).textContent = `Actualizado ${new Date().toLocaleTimeString("es-AR", { hourCycle: "h23" })}`;
    } catch (error) {
      $("[data-list]", root).innerHTML = emptyState("No pudimos cargar las reservas", error.message);
    }
  };

  root.addEventListener("change", (e) => {
    if (e.target.matches("[data-event]")) {
      eventId = e.target.value;
      remember.set(`live-event-${state.club.id}`, eventId);
      $("[data-list]", root).innerHTML = skeleton(1);
      load();
    }
  });
  root.addEventListener("click", (e) => {
    const chip = e.target.closest("[data-filter]");
    if (chip) {
      filter = chip.dataset.filter;
      $$("[data-filter]", root).forEach((c) => c.classList.toggle("is-active", c === chip));
      draw();
    }
    if (e.target.closest("[data-refresh]")) load();
  });
  await load();
  state.timers.push(setInterval(load, 20000));
}

// ═════════════════════════════ 2. Boliches (+ usuarios para SUPER_ADMIN) ═════════════════════════════

async function renderClubs(root) {
  root.innerHTML = `
    ${isSuper() ? '<div class="segmented" style="max-width:420px;margin-bottom:16px" data-sub><button data-view="club" class="is-active">Boliche</button><button data-view="users">Usuarios de la plataforma</button></div>' : ""}
    <div data-sub-body></div>`;
  const show = (view) => {
    $$("[data-view]", root).forEach((b) => b.classList.toggle("is-active", b.dataset.view === view));
    const body = freshBox($("[data-sub-body]", root));
    if (view === "users") return renderUsers(body);
    return renderClubForm(body, state.club ? "edit" : "create");
  };
  root.addEventListener("click", (e) => {
    const b = e.target.closest("[data-view]");
    if (b) show(b.dataset.view);
  });
  show("club");
}

async function renderClubForm(box, mode) {
  const club = mode === "edit" ? state.club : null;
  const tiers = (club?.refundPolicy?.tiers ?? [
    { minHoursBefore: 72, refundPercent: 100 },
    { minHoursBefore: 48, refundPercent: 50 },
    { minHoursBefore: 24, refundPercent: 25 },
  ])
    .slice()
    .sort((a, b) => b.minHoursBefore - a.minHoursBefore);
  let logoUrl = club?.logoUrl ?? null;

  let owners = [];
  if (mode === "create" && isSuper()) {
    try {
      owners = (await api.get("/api/users?role=CLUB_ADMIN&take=500")).users;
    } catch {
      owners = [];
    }
  }

  const tierRow = (t) => `
    <div class="tier-row" data-tier>
      <label class="field"><span>Horas antes (mín.)</span><input type="number" name="hours" min="0" max="720" step="1" value="${t.minHoursBefore}" required /></label>
      <label class="field"><span>% reintegro</span><input type="number" name="percent" min="0" max="100" step="1" value="${t.refundPercent}" required /></label>
      <button type="button" class="btn btn-ghost btn-sm" data-remove-tier aria-label="Quitar tramo" style="margin-bottom:14px">✕</button>
    </div>`;

  box.innerHTML = `
    <div class="layout-split">
      <form class="card stack" data-club-form novalidate>
        <div class="row-between">
          <h3 style="margin:0">${mode === "edit" ? `Editar ${escapeHtml(club.name)}` : "Nuevo boliche"}</h3>
          ${mode === "edit" ? '<button type="button" class="btn btn-ghost btn-sm" data-new-club>＋ Nuevo boliche</button>' : state.club ? '<button type="button" class="btn btn-ghost btn-sm" data-cancel-new>Cancelar</button>' : ""}
        </div>
        <div class="logo-picker">
          <span data-logo-preview>${clubLogoHtml({ name: club?.name ?? "K", logoUrl })}</span>
          <div class="stack" style="gap:6px">
            <button type="button" class="btn btn-ghost btn-sm" data-logo>Subir logo (1:1)</button>
            <button type="button" class="btn btn-ghost btn-sm" data-logo-remove ${logoUrl ? "" : "hidden"}>Quitar logo</button>
          </div>
        </div>
        <label class="field"><span>Nombre</span><input name="name" maxlength="80" required value="${escapeHtml(club?.name ?? "")}" /></label>
        <div class="grid grid-2">
          <label class="field"><span>Zona</span><select name="zone">${Object.entries(ZONES)
            .map(([k, v]) => `<option value="${k}" ${club?.zone === k ? "selected" : ""}>${v}</option>`)
            .join("")}</select></label>
          <label class="field"><span>Valor del Kluby Point (ARS)</span><input name="pointValue" type="number" min="0.01" max="100000" step="0.01" required value="${club?.pointValue ?? 10}" /></label>
        </div>
        <label class="field"><span>Dirección</span><input name="address" maxlength="200" required value="${escapeHtml(club?.address ?? "")}" /></label>
        <label class="field"><span>Contacto (teléfono, email o Instagram)</span><input name="contact" maxlength="200" required value="${escapeHtml(club?.contact ?? "")}" /></label>
        <label class="field"><span>Descripción</span><textarea name="description" maxlength="2000" required>${escapeHtml(club?.description ?? "")}</textarea></label>
        ${
          mode === "create" && isSuper()
            ? `<div class="grid grid-2">
                <label class="field"><span>Dueño</span><select name="ownerId"><option value="">Yo (super admin)</option><option value="__new__">＋ Crear nuevo dueño</option>${owners
                  .map((o) => `<option value="${o.id}">${escapeHtml(o.fullName)} · ${escapeHtml(o.email)}</option>`)
                  .join("")}</select></label>
                <label class="field"><span>Plan inicial</span><select name="plan"><option value="BASIC">Básico (4%)</option><option value="PREMIUM">Premium (2%)</option></select></label>
              </div>
              <fieldset class="card" style="padding:14px" data-new-owner hidden>
                <legend class="field-label" style="padding:0 6px">Cuenta del nuevo dueño</legend>
                <p class="tiny muted" style="margin-top:0">Se crea junto con el boliche. Pasale el email y la contraseña al dueño para que entre a su panel.</p>
                <div class="grid grid-2">
                  <label class="field"><span>Nombre y apellido</span><input name="ownerFullName" maxlength="120" autocomplete="off" /></label>
                  <label class="field"><span>Teléfono</span><input name="ownerPhone" type="tel" maxlength="30" autocomplete="off" /></label>
                  <label class="field"><span>Email</span><input name="ownerEmail" type="email" maxlength="200" autocomplete="off" /></label>
                  <label class="field"><span>Contraseña (mín. 8)</span><input name="ownerPassword" type="text" minlength="8" maxlength="128" autocomplete="new-password" /></label>
                </div>
              </fieldset>`
            : mode === "create"
              ? '<p class="small muted">El plan inicial es el que elegiste al registrarte. Podés pasar a Premium cuando quieras.</p>'
              : ""
        }
        <fieldset class="card" style="padding:14px">
          <legend class="field-label" style="padding:0 6px">Política de reintegros</legend>
          <p class="tiny muted" style="margin-top:0">Se aplica el tramo de mayor anticipación que se cumpla. Con menos horas que el último tramo, no hay reintegro.</p>
          <div data-tiers>${tiers.map(tierRow).join("")}</div>
          <button type="button" class="btn btn-ghost btn-sm" data-add-tier>＋ Agregar tramo</button>
        </fieldset>
        <button class="btn btn-primary btn-block btn-lg" type="submit">${mode === "edit" ? "Guardar cambios" : "Crear boliche"}</button>
      </form>

      <aside class="stack">
        ${
          club
            ? `<section class="card">
                <h3>Resumen</h3>
                <dl class="kv">
                  <dt>Plan</dt><dd>${club.plan === "PREMIUM" ? '<span class="plan-badge is-premium">★ PREMIUM</span>' : '<span class="plan-badge">BÁSICO</span>'}</dd>
                  <dt>Comisión Kluby</dt><dd>${club.plan === "PREMIUM" ? "2%" : "4%"}</dd>
                  <dt>Estado</dt><dd>${club.isActive ? '<span class="badge badge-success">Activo</span>' : '<span class="badge badge-danger">De baja</span>'}</dd>
                  <dt>Página pública</dt><dd><a href="boliche.html?id=${club.id}" target="_blank" rel="noopener">Ver ficha →</a></dd>
                </dl>
                ${club.plan !== "PREMIUM" ? '<button class="btn btn-gold btn-block" style="margin-top:14px" data-upgrade>★ Activar Premium</button>' : ""}
              </section>
              <section class="card">
                <h3>Zona de riesgo</h3>
                ${
                  club.isActive
                    ? '<p class="small muted">La baja oculta el boliche y sus eventos. Se conserva el historial de reservas y pagos. No se puede dar de baja con reservas activas.</p><button class="btn btn-danger btn-block" data-deactivate>Dar de baja el boliche</button>'
                    : '<p class="small muted">El boliche está oculto para los clientes.</p><button class="btn btn-success btn-block" data-reactivate>Reactivar boliche</button>'
                }
              </section>`
            : ""
        }
      </aside>
    </div>`;

  const form = $("[data-club-form]", box);
  form.elements.ownerId?.addEventListener("change", (e) => {
    const isNew = e.target.value === "__new__";
    $("[data-new-owner]", form).hidden = !isNew;
    if (isNew) form.elements.ownerFullName.focus();
  });

  box.addEventListener("click", async (e) => {
    if (e.target.closest("[data-new-club]")) return renderClubForm(freshBox(box), "create");
    if (e.target.closest("[data-cancel-new]")) return renderClubForm(freshBox(box), "edit");
    if (e.target.closest("[data-add-tier]")) {
      if ($$("[data-tier]", box).length >= 10) return toast("Máximo 10 tramos", "warning");
      return $("[data-tiers]", box).insertAdjacentHTML("beforeend", tierRow({ minHoursBefore: 12, refundPercent: 0 }));
    }
    const rm = e.target.closest("[data-remove-tier]");
    if (rm) {
      if ($$("[data-tier]", box).length <= 1) return toast("La política necesita al menos un tramo", "warning");
      return rm.closest("[data-tier]").remove();
    }
    if (e.target.closest("[data-logo]")) {
      const dataUrl = await openImageCropper({ aspect: 1, outputWidth: 512, title: "Logo del boliche (1:1)" });
      if (!dataUrl) return;
      try {
        toast("Subiendo logo…", "info");
        logoUrl = await uploadImage(dataUrl);
        $("[data-logo-preview]", box).innerHTML = clubLogoHtml({ name: form.elements.name.value || "K", logoUrl });
        $("[data-logo-remove]", box).hidden = false;
        toast("Logo listo. Guardá los cambios para aplicarlo.", "success");
      } catch (error) {
        toastError(error);
      }
      return;
    }
    if (e.target.closest("[data-logo-remove]")) {
      logoUrl = null;
      $("[data-logo-preview]", box).innerHTML = clubLogoHtml({ name: form.elements.name.value || "K", logoUrl: null });
      e.target.closest("[data-logo-remove]").hidden = true;
      return;
    }
    if (e.target.closest("[data-deactivate]")) {
      const ok = await confirmDialog({
        title: "Dar de baja el boliche",
        message: `<p>¿Seguro que querés dar de baja <strong>${escapeHtml(club.name)}</strong>? Los clientes dejan de verlo.</p>`,
        confirmText: "Dar de baja",
        danger: true,
      });
      if (!ok) return;
      try {
        const res = await api.del(`/api/clubs/${club.id}`);
        toast(res.message ?? "Boliche dado de baja", "success");
        await reloadClubs(club.id);
        renderTab();
      } catch (error) {
        toastError(error);
      }
      return;
    }
    if (e.target.closest("[data-reactivate]")) {
      try {
        await api.patch(`/api/clubs/${club.id}`, { isActive: true });
        toast("Boliche reactivado", "success");
        await reloadClubs(club.id);
        renderTab();
      } catch (error) {
        toastError(error);
      }
    }
  });

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = form.elements;
    const tiersInput = $$("[data-tier]", box).map((row) => ({
      minHoursBefore: Number(row.querySelector('[name="hours"]').value),
      refundPercent: Number(row.querySelector('[name="percent"]').value),
    }));
    if (tiersInput.some((t) => !Number.isInteger(t.minHoursBefore) || t.minHoursBefore < 0 || t.minHoursBefore > 720 || !Number.isInteger(t.refundPercent) || t.refundPercent < 0 || t.refundPercent > 100)) {
      return toast("Revisá la política: horas entre 0 y 720 y porcentajes enteros entre 0 y 100", "warning");
    }
    if (new Set(tiersInput.map((t) => t.minHoursBefore)).size !== tiersInput.length) return toast("Hay dos tramos con las mismas horas", "warning");
    const body = {
      name: f.name.value.trim(),
      zone: f.zone.value,
      address: f.address.value.trim(),
      contact: f.contact.value.trim(),
      description: f.description.value.trim(),
      pointValue: Number(f.pointValue.value),
      logoUrl,
      refundPolicy: { tiers: tiersInput.sort((a, b) => b.minHoursBefore - a.minHoursBefore) },
    };
    if (body.name.length < 2 || body.address.length < 3 || body.contact.length < 3 || !body.description) return toast("Completá nombre, dirección, contacto y descripción", "warning");
    if (!(body.pointValue > 0)) return toast("El valor del punto tiene que ser mayor a 0", "warning");
    if (mode === "create" && isSuper()) {
      if (f.ownerId.value === "__new__") {
        const newOwner = {
          fullName: f.ownerFullName.value.trim(),
          phone: f.ownerPhone.value.trim(),
          email: f.ownerEmail.value.trim().toLowerCase(),
          password: f.ownerPassword.value,
        };
        if (newOwner.fullName.length < 2) return toast("Ingresá el nombre del nuevo dueño", "warning");
        if (newOwner.phone.length < 6) return toast("Ingresá un teléfono válido para el dueño", "warning");
        if (!/^\S+@\S+\.\S+$/.test(newOwner.email)) return toast("Ingresá un email válido para el dueño", "warning");
        if (newOwner.password.length < 8) return toast("La contraseña del dueño necesita al menos 8 caracteres", "warning");
        body.newOwner = newOwner;
      } else if (f.ownerId.value) {
        body.ownerId = f.ownerId.value;
      }
      body.plan = f.plan.value;
    }
    await withLoading(form.querySelector('[type="submit"]'), async () => {
      try {
        const { club: saved, owner } = mode === "edit" ? await api.patch(`/api/clubs/${club.id}`, body) : await api.post("/api/clubs", body);
        if (owner) toast(`¡${saved.name} creado! El dueño ya puede entrar con ${owner.email}`, "success", 8000);
        else toast(mode === "edit" ? "Cambios guardados" : `¡${saved.name} creado!`, "success");
        await reloadClubs(saved.id);
        renderTab();
      } catch (error) {
        toastError(error);
      }
    });
  });
}

function freshBox(box) {
  const fresh = box.cloneNode(false);
  box.replaceWith(fresh);
  return fresh;
}

async function renderUsers(box) {
  box.innerHTML = `
    <div class="toolbar">
      <label class="field grow"><span>Buscar</span><input class="input" type="search" placeholder="Nombre o email" data-q /></label>
      <label class="field"><span>Rol</span><select class="select" data-role><option value="">Todos</option>${Object.entries(ROLE_LABEL)
        .map(([k, v]) => `<option value="${k}">${v}</option>`)
        .join("")}</select></label>
      <button class="btn btn-primary" data-new-user style="align-self:flex-end;margin-bottom:14px">＋ Nuevo usuario</button>
    </div>
    <div class="kpis" data-kpis></div>
    <div data-list>${skeleton(1)}</div>`;
  const load = async () => {
    const qs = new URLSearchParams();
    const q = $("[data-q]", box).value.trim();
    const role = $("[data-role]", box).value;
    if (q) qs.set("q", q);
    if (role) qs.set("role", role);
    try {
      const { users, total, byRole } = await api.get(`/api/users?${qs}`);
      $("[data-kpis]", box).innerHTML =
        kpi("Usuarios", formatNumber(Object.values(byRole).reduce((a, b) => a + b, 0)), { tone: "violet" }) +
        kpi("Clientes", formatNumber(byRole.CLIENT ?? 0)) +
        kpi("Dueños", formatNumber(byRole.CLUB_ADMIN ?? 0), { tone: "gold" }) +
        kpi("Personal", formatNumber((byRole.STAFF ?? 0) + (byRole.PUERTA ?? 0)), { hint: "Publi + Puerta" });
      $("[data-list]", box).innerHTML = users.length
        ? `<p class="small muted">${formatNumber(total)} resultado(s)${total > users.length ? `, mostrando ${users.length}` : ""}. Por privacidad no se muestran DNI ni fechas de nacimiento.</p>
           <div class="table-wrap"><table class="data-table">
            <thead><tr><th>Usuario</th><th>Email</th><th>Teléfono</th><th>Rol</th><th class="num">Boliches</th><th class="num">Reservas</th><th>Alta</th><th></th></tr></thead>
            <tbody>${users
              .map(
                (u) => `<tr>
                  <td><div class="row" style="gap:8px;flex-wrap:nowrap">${avatarHtml(u)}<strong>${escapeHtml(u.fullName)}</strong>${u.isActive ? "" : ' <span class="badge badge-danger">Inactivo</span>'}</div></td>
                  <td>${escapeHtml(u.email)}</td>
                  <td>${escapeHtml(u.phone)}</td>
                  <td><span class="badge ${u.role === "SUPER_ADMIN" ? "badge-gold" : u.role === "CLUB_ADMIN" ? "badge-violet" : "badge-muted"}">${ROLE_LABEL[u.role] ?? u.role}</span></td>
                  <td class="num">${u.ownedClubs || "—"}</td>
                  <td class="num">${u.reservations || "—"}</td>
                  <td class="small">${formatDay(u.createdAt)}</td>
                  <td><div class="row" style="gap:6px;flex-wrap:nowrap;justify-content:flex-end">
                    <button class="btn btn-ghost btn-sm" data-edit-user="${u.id}">Editar</button>
                    ${u.id === state.user.id ? "" : `<button class="btn btn-danger btn-sm" data-delete-user="${u.id}" data-name="${escapeHtml(u.fullName)}">Eliminar</button>`}
                  </div></td>
                </tr>`,
              )
              .join("")}</tbody></table></div>`
        : emptyState("Sin resultados", "Probá con otra búsqueda.");
    } catch (error) {
      $("[data-list]", box).innerHTML = emptyState("No pudimos cargar los usuarios", error.message);
    }
  };
  $("[data-q]", box).addEventListener("input", debounce(load, 300));
  $("[data-role]", box).addEventListener("change", load);
  box.addEventListener("click", async (e) => {
    if (e.target.closest("[data-new-user]")) return openUserForm(null, load);
    const edit = e.target.closest("[data-edit-user]");
    if (edit) {
      try {
        const { user } = await api.get(`/api/users/${edit.dataset.editUser}`);
        openUserForm(user, load);
      } catch (error) {
        toastError(error);
      }
      return;
    }
    const del = e.target.closest("[data-delete-user]");
    if (del) deleteUser(del.dataset.deleteUser, del.dataset.name, load);
  });
  load();
}

/** Modal de alta (user = null) o edición de un usuario. */
function openUserForm(user, onSaved) {
  const isEdit = !!user;
  const isMe = isEdit && user.id === state.user.id;
  const modal = openModal({
    title: isEdit ? `Editar ${user.fullName}` : "Nuevo usuario",
    size: "md",
    content: `
      <form class="stack" data-user-form novalidate>
        <div class="grid grid-2">
          <label class="field"><span>Nombre y apellido</span><input name="fullName" maxlength="120" required value="${escapeHtml(user?.fullName ?? "")}" /></label>
          <label class="field"><span>Teléfono</span><input name="phone" type="tel" maxlength="30" required value="${escapeHtml(user?.phone ?? "")}" /></label>
          <label class="field"><span>Email</span><input name="email" type="email" maxlength="200" required autocomplete="off" value="${escapeHtml(user?.email ?? "")}" /></label>
          <label class="field"><span>DNI (opcional)</span><input name="dni" inputmode="numeric" maxlength="8" value="${escapeHtml(user?.dni ?? "")}" /></label>
          <label class="field"><span>Rol</span><select name="role" ${isMe ? "disabled" : ""}>${Object.entries(ROLE_LABEL)
            .map(([k, v]) => `<option value="${k}" ${(user?.role ?? "CLIENT") === k ? "selected" : ""}>${v}</option>`)
            .join("")}</select></label>
          <label class="field"><span>${isEdit ? "Nueva contraseña (vacío = no cambiar)" : "Contraseña (mín. 8)"}</span><input name="password" type="text" minlength="8" maxlength="128" autocomplete="new-password" ${isEdit ? "" : "required"} /></label>
        </div>
        ${
          isEdit && !isMe
            ? `<label class="row" style="gap:8px"><input type="checkbox" name="isActive" ${user.isActive ? "checked" : ""} /><span>Cuenta habilitada <span class="muted small">(si la deshabilitás no puede iniciar sesión)</span></span></label>`
            : ""
        }
        ${isMe ? '<p class="tiny muted">Es tu propia cuenta: no podés cambiarte el rol ni deshabilitarte.</p>' : ""}
        <div class="modal-actions">
          <button type="button" class="btn btn-ghost" data-act="cancel">Cancelar</button>
          <button type="submit" class="btn btn-primary">${isEdit ? "Guardar cambios" : "Crear usuario"}</button>
        </div>
      </form>`,
  });
  const form = $("[data-user-form]", modal.body);
  form.elements.fullName.focus();
  $("[data-act=cancel]", modal.body).addEventListener("click", () => modal.close());
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = form.elements;
    const body = {
      fullName: f.fullName.value.trim(),
      phone: f.phone.value.trim(),
      email: f.email.value.trim().toLowerCase(),
    };
    const dni = f.dni.value.trim();
    const password = f.password.value;
    if (body.fullName.length < 2) return toast("Ingresá el nombre", "warning");
    if (body.phone.length < 6) return toast("Ingresá un teléfono válido", "warning");
    if (!/^\S+@\S+\.\S+$/.test(body.email)) return toast("Ingresá un email válido", "warning");
    if (dni && !/^\d{7,8}$/.test(dni)) return toast("El DNI debe tener 7 u 8 dígitos", "warning");
    if ((!isEdit || password) && password.length < 8) return toast("La contraseña necesita al menos 8 caracteres", "warning");
    if (isEdit) body.dni = dni || null;
    else if (dni) body.dni = dni;
    if (password) body.password = password;
    if (!isMe) body.role = f.role.value;
    if (f.isActive) body.isActive = f.isActive.checked;
    await withLoading(form.querySelector('[type="submit"]'), async () => {
      try {
        const res = isEdit ? await api.patch(`/api/users/${user.id}`, body) : await api.post("/api/users", body);
        toast(isEdit ? "Usuario actualizado" : `Usuario creado. Ya puede entrar con ${res.user.email}`, "success", isEdit ? undefined : 7000);
        modal.close();
        onSaved();
      } catch (error) {
        toastError(error);
      }
    });
  });
}

async function deleteUser(id, name, onDone) {
  const ok = await confirmDialog({
    title: "Eliminar usuario",
    message: `<p>¿Seguro que querés eliminar a <strong>${escapeHtml(name)}</strong>? Esta acción no se puede deshacer.</p>`,
    confirmText: "Eliminar",
    danger: true,
  });
  if (!ok) return;
  try {
    await api.del(`/api/users/${id}`);
    toast("Usuario eliminado", "success");
    onDone();
  } catch (error) {
    if (error.body?.details?.code !== "HAS_HISTORY") return toastError(error);
    // Con historial no se puede borrar sin romper reservas o boliches: se ofrece deshabilitarlo.
    const disable = await confirmDialog({
      title: "No se puede eliminar",
      message: `<p><strong>${escapeHtml(name)}</strong> tiene boliches, reservas o actividad registrada, así que no se puede borrar sin perder ese historial.</p><p>¿Querés deshabilitar la cuenta? No va a poder iniciar sesión y podés reactivarla cuando quieras.</p>`,
      confirmText: "Deshabilitar cuenta",
      danger: true,
    });
    if (!disable) return;
    try {
      await api.patch(`/api/users/${id}`, { isActive: false });
      toast("Cuenta deshabilitada", "success");
      onDone();
    } catch (err) {
      toastError(err);
    }
  }
}

// ═════════════════════════════ 3. Eventos, pisos, diseñador 2D y carta ═════════════════════════════

async function renderEvents(root) {
  const ev = { events: [], selectedId: remember.get(`event-${state.club.id}`), sub: "data", showPast: false };
  root.innerHTML = `
    <div class="events-layout">
      <aside class="card" style="margin-bottom:16px">
        <div class="row-between"><h3 style="margin:0">Eventos</h3><button class="btn btn-primary btn-sm" data-new-event>＋ Nuevo</button></div>
        <label class="check" style="margin:10px 0"><input type="checkbox" data-show-past /><span class="small">Mostrar eventos pasados</span></label>
        <div class="side-list" data-list>${skeleton(2)}</div>
      </aside>
      <section data-detail></section>
    </div>`;

  const listEl = $("[data-list]", root);

  const drawList = () => {
    const now = Date.now();
    const visible = ev.events.filter((e) => ev.showPast || new Date(e.endsAt).getTime() >= now || e.id === ev.selectedId);
    listEl.innerHTML = visible.length
      ? visible
          .map((e) => {
            const past = new Date(e.endsAt).getTime() < now;
            return `<button class="list-item ${e.id === ev.selectedId ? "is-active" : ""}" data-event="${e.id}">
              <div class="grow">
                <strong>${escapeHtml(e.name)}</strong>
                <div class="tiny muted">${escapeHtml(formatDay(e.date))} · ${escapeHtml(e.startTime)}–${escapeHtml(e.endTime)}</div>
                <div class="row" style="gap:4px;margin-top:6px">
                  ${past ? '<span class="badge badge-muted">Pasado</span>' : e.isPublished ? '<span class="badge badge-success">Publicado</span>' : '<span class="badge badge-warning">Borrador</span>'}
                  <span class="badge badge-muted">${e.tablesCount} mesas</span>
                  ${e.activeReservations ? `<span class="badge badge-violet">${e.activeReservations} reservas</span>` : ""}
                </div>
              </div>
            </button>`;
          })
          .join("")
      : emptyState("Sin eventos próximos", "Creá uno o mostrá los pasados.");
  };

  const loadEvents = async () => {
    const { events } = await api.get(`/api/clubs/${state.club.id}/events`);
    ev.events = events.sort((a, b) => new Date(a.startsAt) - new Date(b.startsAt));
    if (ev.selectedId && !ev.events.some((e) => e.id === ev.selectedId)) ev.selectedId = null;
    drawList();
  };

  const openDetail = (id, sub = "data") => {
    ev.selectedId = id;
    ev.sub = sub;
    remember.set(`event-${state.club.id}`, id);
    drawList();
    const detail = freshContainer("[data-detail]");
    const event = id ? ev.events.find((e) => e.id === id) : null;
    renderEventDetail(detail, event, {
      sub,
      onSaved: async (saved, nextSub) => {
        await loadEvents();
        openDetail(saved.id, nextSub ?? ev.sub);
      },
      onDeleted: async () => {
        ev.selectedId = null;
        remember.set(`event-${state.club.id}`, null);
        await loadEvents();
        openDetail(null);
      },
      onSubChange: (s) => (ev.sub = s),
      onMapChanged: loadEvents,
    });
  };

  root.addEventListener("click", async (e) => {
    const item = e.target.closest("[data-event]");
    if (item && item.dataset.event !== ev.selectedId) {
      if (!(await confirmDiscard())) return;
      state.hasUnsaved = () => false;
      return openDetail(item.dataset.event, ev.sub);
    }
    if (e.target.closest("[data-new-event]")) {
      if (!(await confirmDiscard())) return;
      state.hasUnsaved = () => false;
      openDetail(null, "data");
    }
  });
  $("[data-show-past]", root).addEventListener("change", (e) => {
    ev.showPast = e.target.checked;
    drawList();
  });

  await loadEvents();
  const initial = ev.selectedId ?? ev.events.find((e) => new Date(e.endsAt).getTime() >= Date.now())?.id ?? null;
  openDetail(initial, "data");
}

function renderEventDetail(box, event, { sub, onSaved, onDeleted, onSubChange, onMapChanged }) {
  const isNew = !event;
  box.innerHTML = `
    <div class="card" style="margin-bottom:14px">
      <div class="row-between">
        <div><h3 style="margin:0">${isNew ? "Nuevo evento" : escapeHtml(event.name)}</h3>${isNew ? "" : `<span class="muted small">${escapeHtml(formatDay(event.date))} · ${escapeHtml(event.startTime)} a ${escapeHtml(event.endTime)}</span>`}</div>
        ${isNew ? "" : `<a class="btn btn-ghost btn-sm" href="app.html#/reservar?club=${state.club.id}&event=${event.id}" target="_blank" rel="noopener">Ver como cliente ↗</a>`}
      </div>
      <div class="segmented" style="margin-top:12px" data-subtabs>
        <button data-sub="data">Datos y flyer</button>
        <button data-sub="map" ${isNew ? "disabled" : ""}>Pisos y mesas 2D</button>
        <button data-sub="menu" ${isNew ? "disabled" : ""}>Carta de botellas</button>
      </div>
    </div>
    <div data-sub-body></div>`;

  const show = async (s) => {
    if (s !== sub && !(await confirmDiscard())) return;
    state.hasUnsaved = () => false;
    sub = s;
    onSubChange(s);
    $$("[data-sub]", box).forEach((b) => b.classList.toggle("is-active", b.dataset.sub === s));
    const body = freshBox($("[data-sub-body]", box));
    body.innerHTML = skeleton(1);
    try {
      if (s === "map") await renderFloorsAndDesigner(body, event, onMapChanged);
      else if (s === "menu") await renderMenu(body, event);
      else renderEventForm(body, event, { onSaved, onDeleted });
    } catch (error) {
      body.innerHTML = emptyState("No pudimos cargar esta sección", error.message);
    }
  };
  $("[data-subtabs]", box).addEventListener("click", (e) => {
    const b = e.target.closest("[data-sub]");
    if (b && !b.disabled) show(b.dataset.sub);
  });
  sub = isNew ? "data" : sub;
  $$("[data-sub]", box).forEach((b) => b.classList.toggle("is-active", b.dataset.sub === sub));
  const body = $("[data-sub-body]", box);
  if (sub === "map") renderFloorsAndDesigner(body, event, onMapChanged).catch((error) => (body.innerHTML = emptyState("No pudimos cargar el mapa", error.message)));
  else if (sub === "menu") renderMenu(body, event).catch((error) => (body.innerHTML = emptyState("No pudimos cargar la carta", error.message)));
  else renderEventForm(body, event, { onSaved, onDeleted });
}

// ── Datos del evento + flyer 3:4 ──
function renderEventForm(box, event, { onSaved, onDeleted }) {
  const isNew = !event;
  let flyerUrl = event?.flyerImageUrl ?? null;
  const today = arDateKey();
  box.innerHTML = `
    <form class="card stack" data-event-form novalidate>
      <label class="field"><span>Nombre del evento</span><input name="name" maxlength="120" required value="${escapeHtml(event?.name ?? "")}" placeholder="Ej: Kora Saturday" /></label>
      <div class="grid grid-3">
        <label class="field"><span>Fecha</span><input name="date" type="date" required min="${isNew ? today : ""}" value="${event ? arDateKey(event.date) : ""}" /></label>
        <label class="field"><span>Hora de inicio</span><input name="startTime" type="time" required value="${escapeHtml(event?.startTime ?? "00:30")}" /></label>
        <label class="field"><span>Hora de cierre</span><input name="endTime" type="time" required value="${escapeHtml(event?.endTime ?? "06:00")}" /></label>
      </div>
      <p class="tiny muted" style="margin-top:-6px">Si el cierre es anterior al inicio, el evento termina al día siguiente.</p>
      <label class="field"><span>Género musical</span><input name="genre" list="genres" maxlength="60" required value="${escapeHtml(event?.genre ?? "")}" /></label>
      <datalist id="genres">${GENRES.map((g) => `<option value="${g}"></option>`).join("")}</datalist>
      <label class="field"><span>Descripción</span><textarea name="description" maxlength="2000">${escapeHtml(event?.description ?? "")}</textarea></label>
      <div class="flyer-picker">
        <div class="flyer-preview" data-flyer-preview style="${flyerUrl ? `background-image:url('${escapeHtml(assetSrc(flyerUrl))}')` : ""}">${flyerUrl ? "" : "Sin flyer"}</div>
        <div class="stack" style="gap:6px">
          <button type="button" class="btn btn-ghost btn-sm" data-flyer>Subir flyer (3:4)</button>
          <button type="button" class="btn btn-ghost btn-sm" data-flyer-remove ${flyerUrl ? "" : "hidden"}>Quitar flyer</button>
          <span class="tiny muted">PNG, JPG o WebP. Lo recortás en formato 3:4.</span>
        </div>
      </div>
      <label class="switch"><span><strong>Publicado</strong><br /><span class="muted small">Visible para los clientes y abierto a reservas.</span></span><input type="checkbox" name="isPublished" ${event?.isPublished === false ? "" : "checked"} /></label>
      <div class="row">
        <button class="btn btn-primary grow" type="submit">${isNew ? "Crear evento" : "Guardar cambios"}</button>
        ${isNew ? "" : '<button class="btn btn-danger" type="button" data-delete>Eliminar</button>'}
      </div>
    </form>`;

  const form = $("[data-event-form]", box);
  const preview = $("[data-flyer-preview]", box);

  box.addEventListener("click", async (e) => {
    if (e.target.closest("[data-flyer-preview]") && flyerUrl) return openLightbox(assetSrc(flyerUrl), event?.name ?? "Flyer");
    if (e.target.closest("[data-flyer]")) {
      const dataUrl = await openImageCropper({ aspect: 3 / 4, outputWidth: 900, title: "Flyer del evento (3:4)" });
      if (!dataUrl) return;
      try {
        toast("Subiendo flyer…", "info");
        flyerUrl = await uploadImage(dataUrl);
        preview.style.backgroundImage = `url('${assetSrc(flyerUrl)}')`;
        preview.textContent = "";
        $("[data-flyer-remove]", box).hidden = false;
        toast("Flyer listo. Guardá para aplicarlo.", "success");
      } catch (error) {
        toastError(error);
      }
      return;
    }
    if (e.target.closest("[data-flyer-remove]")) {
      flyerUrl = null;
      preview.style.backgroundImage = "";
      preview.textContent = "Sin flyer";
      e.target.closest("[data-flyer-remove]").hidden = true;
      return;
    }
    if (e.target.closest("[data-delete]")) {
      const ok = await confirmDialog({
        title: "Eliminar evento",
        message: `<p>¿Eliminar <strong>${escapeHtml(event.name)}</strong>? Si tiene historial de reservas se despublica en lugar de borrarse.</p>`,
        confirmText: "Eliminar",
        danger: true,
      });
      if (!ok) return;
      try {
        const res = await api.del(`/api/events/${event.id}`);
        if (res.archived) toast(res.message, "info", 6000);
        else toast("Evento eliminado", "success");
        onDeleted();
      } catch (error) {
        // 409: el backend bloquea el borrado si hay reservas activas y explica cuántas.
        toast(error.status === 409 ? `No se puede eliminar: ${error.message}` : error.message, "error", 7000);
      }
    }
  });

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = form.elements;
    const body = {
      name: f.name.value.trim(),
      date: f.date.value,
      startTime: f.startTime.value,
      endTime: f.endTime.value,
      genre: f.genre.value.trim(),
      description: f.description.value.trim(),
      isPublished: f.isPublished.checked,
      flyerImageUrl: flyerUrl,
    };
    if (body.name.length < 2 || !body.date || !body.startTime || !body.endTime || body.genre.length < 2) {
      return toast("Completá nombre, fecha, horarios y género", "warning");
    }
    if (isNew && body.date < today) return toast("La fecha no puede ser anterior a hoy", "warning");
    await withLoading(form.querySelector('[type="submit"]'), async () => {
      try {
        const { event: saved } = isNew ? await api.post("/api/events", { ...body, clubId: state.club.id }) : await api.patch(`/api/events/${event.id}`, body);
        toast(isNew ? "Evento creado. Ahora diseñá el mapa de mesas." : "Evento guardado", "success");
        onSaved(saved, isNew ? "map" : undefined);
      } catch (error) {
        toastError(error);
      }
    });
  });
}

// ── Pisos + diseñador 2D (drag & drop con mouse y touch) ──
async function renderFloorsAndDesigner(box, event, onMapChanged) {
  const [floorsRes, tablesRes] = await Promise.all([api.get(`/api/events/${event.id}/floors`), api.get(`/api/events/${event.id}/tables`)]);
  let keySeq = 0;
  const toLocal = (t) => ({
    key: `k${++keySeq}`,
    id: t.id ?? null,
    floorId: t.floorId ?? null,
    label: t.label,
    capacity: t.capacity,
    price: Number(t.price),
    depositPercent: t.depositPercent,
    consumptionPercent: t.consumptionPercent,
    posX: Number(t.posX),
    posY: Number(t.posY),
    locked: Boolean(t.status && t.status !== "AVAILABLE"),
  });
  const zonesByFloor = (floors) => Object.fromEntries(floors.map((f) => [f.id, (Array.isArray(f.zones) ? f.zones : []).map((z) => ({ ...z }))]));
  const d = {
    floors: floorsRes.floors,
    tables: [...tablesRes.floors.flatMap((f) => f.tables), ...(tablesRes.unassignedTables ?? [])].map(toLocal),
    // Sectores por piso: { [floorId]: [{ id, kind, name, x, y, w, h }] } en % del lienzo.
    zones: zonesByFloor(floorsRes.floors),
    floorId: null,
    selected: null, // key de la mesa seleccionada
    selectedZone: null, // id del sector seleccionado (excluyente con `selected`)
    dirty: false,
  };
  d.floorId = d.floors[0]?.id ?? null;
  // Mesas sin piso (datos viejos): se asignan al primer piso para poder editarlas.
  d.tables.forEach((t) => {
    if (!t.floorId && d.floorId) {
      t.floorId = d.floorId;
      d.dirty = true;
    }
  });
  state.hasUnsaved = () => d.dirty;

  box.innerHTML = `
    <section class="card" style="margin-bottom:14px">
      <div class="row-between" style="flex-wrap:wrap;gap:8px"><h3 style="margin:0">Pisos <span class="muted small">(${d.floors.length}/${MAX_FLOORS})</span></h3><div class="row" style="gap:6px"><button class="btn btn-ghost btn-sm" data-copy-layout>Copiar mapa de otro evento</button><button class="btn btn-primary btn-sm" data-add-floor>＋ Agregar piso</button></div></div>
      <div class="grid floor-list" style="margin-top:12px" data-floors></div>
    </section>
    <div class="designer-layout designer">
      <section class="card">
        <div class="row-between" style="margin-bottom:10px">
          <div class="segmented floor-tabs" data-floor-tabs></div>
          <span class="small" data-dirty></span>
        </div>
        <div class="map-canvas" data-canvas tabindex="0" aria-label="Lienzo del mapa de mesas"></div>
        <div class="row" style="margin-top:12px;flex-wrap:wrap">
          <button class="btn btn-ghost" data-add-table>＋ Agregar mesa</button>
          <button class="btn btn-ghost" data-add-zone>＋ Agregar sector</button>
          <button class="btn btn-gold grow" data-save>Guardar layout</button>
          <button class="btn btn-ghost btn-sm" data-discard>Descartar cambios</button>
        </div>
        <p class="tiny muted" style="margin-top:8px">Arrastrá las mesas y los sectores con el mouse o el dedo. Tocá uno para editarlo; con uno seleccionado, las flechas del teclado lo mueven. Para agrandar o achicar un sector, seleccionalo y arrastrá el círculo de la esquina. 🔒 = mesa con reserva activa: se puede mover, pero no eliminar.</p>
      </section>
      <aside class="card" data-editor></aside>
    </div>`;

  const canvas = $("[data-canvas]", box);
  const currentFloor = () => d.floors.find((f) => f.id === d.floorId) ?? null;
  const markDirty = () => {
    d.dirty = true;
    renderDirty();
  };
  const renderDirty = () => {
    $("[data-dirty]", box).innerHTML = d.dirty ? '<span class="dirty-dot"></span>Cambios sin guardar' : '<span class="muted">Todo guardado</span>';
    $("[data-discard]", box).hidden = !d.dirty;
  };

  const renderFloors = () => {
    $("[data-add-floor]", box).disabled = d.floors.length >= MAX_FLOORS;
    $("[data-add-floor]", box).title = d.floors.length >= MAX_FLOORS ? `Máximo ${MAX_FLOORS} pisos por evento` : "";
    box.querySelector("h3 .muted").textContent = `(${d.floors.length}/${MAX_FLOORS})`;
    $("[data-floors]", box).innerHTML = d.floors.length
      ? d.floors
          .map(
            (f) => `<div class="list-item floor-card" data-floor="${f.id}">
              <div class="floor-thumb" style="${f.backgroundImage ? `background-image:url('${escapeHtml(assetSrc(f.backgroundImage))}')` : ""}">${f.backgroundImage ? "" : f.floorIndex}</div>
              <div class="stack" style="gap:6px;min-width:0">
                <input class="input" data-floor-name value="${escapeHtml(f.name)}" maxlength="60" aria-label="Nombre del piso ${f.floorIndex}" />
                <div class="row" style="gap:4px;flex-wrap:wrap">
                  <button class="btn btn-ghost btn-sm" data-floor-template>Usar plantilla</button>
                  <button class="btn btn-ghost btn-sm" data-floor-bg>${f.backgroundImage ? "Cambiar plano" : "Subir plano"}</button>
                  ${f.backgroundImage ? '<button class="btn btn-ghost btn-sm" data-floor-bg-remove>Quitar plano</button>' : ""}
                  <button class="btn btn-ghost btn-sm" data-floor-delete aria-label="Eliminar piso">🗑</button>
                </div>
                <span class="tiny muted">Piso ${f.floorIndex} · ${d.tables.filter((t) => t.floorId === f.id).length} mesas · ${(d.zones[f.id] ?? []).length} sectores</span>
              </div>
            </div>`,
          )
          .join("")
      : emptyState("Sin pisos", "Agregá un piso para empezar a ubicar mesas.");
  };

  const renderFloorTabs = () => {
    $("[data-floor-tabs]", box).innerHTML = d.floors
      .map((f) => `<button data-floor-tab="${f.id}" class="${f.id === d.floorId ? "is-active" : ""}">Piso ${f.floorIndex} · ${escapeHtml(f.name)}</button>`)
      .join("");
  };

  const renderCanvas = () => {
    const floor = currentFloor();
    canvas.classList.toggle("has-bg", Boolean(floor?.backgroundImage));
    canvas.style.backgroundImage = floor?.backgroundImage ? `url("${assetSrc(floor.backgroundImage)}")` : "";
    $$(".map-table, .map-zone", canvas).forEach((el) => el.remove());
    if (!floor) return;
    canvas.insertAdjacentHTML("beforeend", zonesHtml(d.zones[floor.id] ?? [], { selectedId: d.selectedZone, interactive: true }));
    canvas.insertAdjacentHTML(
      "beforeend",
      d.tables
        .filter((t) => t.floorId === floor.id)
        .map(
          (t) =>
            `<div class="map-table ${t.key === d.selected ? "is-selected" : ""} ${t.locked ? "is-locked" : ""}" data-key="${t.key}" style="left:${t.posX}%;top:${t.posY}%" role="button" aria-label="Mesa ${escapeHtml(t.label)}">${escapeHtml(t.label)}<small>${t.capacity}p</small></div>`,
        )
        .join(""),
    );
  };

  const renderEditor = () => {
    const editor = $("[data-editor]", box);
    const zone = currentZone();
    if (zone) return renderZoneEditor(editor, zone);
    const t = d.tables.find((x) => x.key === d.selected);
    if (!t) {
      const onFloor = d.tables.filter((x) => x.floorId === d.floorId);
      editor.innerHTML = `
        <h3>Mesas del piso</h3>
        <p class="muted small">Seleccioná una mesa del lienzo para editar sus propiedades, o agregá una nueva.</p>
        <dl class="kv">
          <dt>Mesas en este piso</dt><dd>${onFloor.length}</dd>
          <dt>Sectores en este piso</dt><dd>${(d.zones[d.floorId] ?? []).length}</dd>
          <dt>Capacidad total</dt><dd>${onFloor.reduce((a, x) => a + Number(x.capacity || 0), 0)} personas</dd>
          <dt>Valor total</dt><dd>${formatARS(onFloor.reduce((a, x) => a + Number(x.price || 0), 0))}</dd>
          <dt>Mesas del evento</dt><dd>${d.tables.length}</dd>
        </dl>`;
      return;
    }
    editor.innerHTML = `
      <div class="row-between"><h3 style="margin:0">Mesa ${escapeHtml(t.label)}</h3>${t.locked ? '<span class="badge badge-warning">🔒 Con reserva</span>' : t.id ? "" : '<span class="badge badge-violet">Nueva</span>'}</div>
      <form class="stack" style="margin-top:12px" data-table-form>
        <label class="field"><span>Etiqueta</span><input name="label" maxlength="40" value="${escapeHtml(t.label)}" required /></label>
        <div class="grid grid-2">
          <label class="field"><span>Capacidad</span><input name="capacity" type="number" min="1" max="50" step="1" value="${t.capacity}" required /></label>
          <label class="field"><span>Precio (ARS)</span><input name="price" type="number" min="1" step="100" value="${t.price}" required /></label>
          <label class="field"><span>% Seña</span><input name="depositPercent" type="number" min="0" max="100" step="1" value="${t.depositPercent}" required /></label>
          <label class="field"><span>% Consumición</span><input name="consumptionPercent" type="number" min="0" max="100" step="1" value="${t.consumptionPercent}" required /></label>
          <label class="field"><span>Posición X %</span><input name="posX" type="number" min="0" max="100" step="0.5" value="${t.posX}" /></label>
          <label class="field"><span>Posición Y %</span><input name="posY" type="number" min="0" max="100" step="0.5" value="${t.posY}" /></label>
        </div>
        <label class="field"><span>Piso</span><select name="floorId">${d.floors.map((f) => `<option value="${f.id}" ${f.id === t.floorId ? "selected" : ""}>Piso ${f.floorIndex} · ${escapeHtml(f.name)}</option>`).join("")}</select></label>
        <p class="small">Seña: <strong data-deposit>${formatARS((t.price * t.depositPercent) / 100)}</strong></p>
        <div class="row">
          <button type="button" class="btn btn-ghost btn-sm" data-duplicate>Duplicar</button>
          <button type="button" class="btn btn-danger btn-sm" data-delete-table ${t.locked ? 'disabled title="Tiene una reserva activa"' : ""}>Eliminar mesa</button>
          <button type="button" class="btn btn-ghost btn-sm" data-deselect>Listo</button>
        </div>
      </form>`;
    const form = $("[data-table-form]", editor);
    form.addEventListener("input", (e) => {
      const el = e.target;
      if (!el.name) return;
      if (el.name === "label") t.label = el.value;
      else if (el.name === "floorId") return;
      else if (el.value !== "") {
        const n = Number(el.value);
        if (!Number.isFinite(n)) return;
        t[el.name] = el.name === "posX" || el.name === "posY" ? Math.min(100, Math.max(0, n)) : n;
      }
      $("[data-deposit]", form).textContent = formatARS((Number(t.price) * Number(t.depositPercent)) / 100);
      markDirty();
      const node = canvas.querySelector(`[data-key="${t.key}"]`);
      if (node) {
        node.style.left = `${t.posX}%`;
        node.style.top = `${t.posY}%`;
        node.innerHTML = `${escapeHtml(t.label)}<small>${t.capacity}p</small>`;
      }
    });
    form.elements.floorId.addEventListener("change", (e) => {
      t.floorId = e.target.value;
      d.floorId = t.floorId;
      markDirty();
      renderFloorTabs();
      renderCanvas();
      renderFloors();
    });
    form.addEventListener("submit", (e) => e.preventDefault());
  };

  const select = (key) => {
    d.selected = key;
    d.selectedZone = null;
    syncZoneSelection();
    renderEditor();
  };

  // ── Sectores (PISTA, BARRA, DJ...) ──
  const floorZones = () => (d.zones[d.floorId] ??= []);
  const currentZone = () => (d.selectedZone ? floorZones().find((z) => z.id === d.selectedZone) ?? null : null);

  // Actualiza la selección sin redibujar el lienzo: rehacer el DOM justo después de soltar
  // (con el puntero capturado por el nodo viejo) deja al navegador sin entregar el próximo toque.
  const syncZoneSelection = () => {
    $$(".map-zone", canvas).forEach((el) => {
      const on = el.dataset.zone === d.selectedZone;
      el.classList.toggle("is-selected", on);
      const handle = el.querySelector("[data-zone-handle]");
      if (on && !handle) el.insertAdjacentHTML("beforeend", '<span class="map-zone-handle" data-zone-handle aria-label="Cambiar tamaño"></span>');
      if (!on && handle) handle.remove();
    });
    $$(".map-table", canvas).forEach((el) => el.classList.toggle("is-selected", el.dataset.key === d.selected));
  };

  const selectZone = (id) => {
    d.selectedZone = id;
    d.selected = null;
    syncZoneSelection();
    renderEditor();
  };

  const placeZoneNode = (zone) => {
    const node = canvas.querySelector(`[data-zone="${CSS.escape(zone.id)}"]`);
    if (!node) return;
    Object.assign(node.style, { left: `${zone.x}%`, top: `${zone.y}%`, width: `${zone.w}%`, height: `${zone.h}%` });
  };

  const addZone = (base = null) => {
    if (!d.floorId) return toast("Primero agregá un piso", "warning");
    if (floorZones().length >= MAX_ZONES_PER_FLOOR) return toast(`Máximo ${MAX_ZONES_PER_FLOOR} sectores por piso`, "warning");
    const zone = clampZone(
      base
        ? { ...base, id: newZoneId(), x: base.x + 4, y: base.y + 4 }
        : { id: newZoneId(), kind: "OTRO", name: ZONE_KINDS.OTRO.label, x: 40, y: 40, w: 20, h: 15 },
    );
    floorZones().push(zone);
    markDirty();
    renderFloors();
    selectZone(zone.id);
  };

  const deleteZone = (id) => {
    d.zones[d.floorId] = floorZones().filter((z) => z.id !== id);
    d.selectedZone = null;
    markDirty();
    renderFloors();
    renderCanvas();
    renderEditor();
  };

  const renderZoneEditor = (editor, zone) => {
    editor.innerHTML = `
      <div class="row-between"><h3 style="margin:0">Sector</h3><span class="badge badge-violet">${ZONE_KINDS[zone.kind]?.icon ?? ""} ${escapeHtml(ZONE_KINDS[zone.kind]?.label ?? "")}</span></div>
      <form class="stack" style="margin-top:12px" data-zone-form>
        <label class="field"><span>Nombre</span><input name="name" maxlength="30" value="${escapeHtml(zone.name)}" required /></label>
        <label class="field"><span>Tipo</span><select name="kind">${Object.entries(ZONE_KINDS)
          .map(([k, v]) => `<option value="${k}" ${k === zone.kind ? "selected" : ""}>${v.icon} ${escapeHtml(v.label)}</option>`)
          .join("")}</select></label>
        <p class="tiny muted">Movelo arrastrándolo; cambiá el tamaño con el círculo de la esquina inferior derecha.</p>
        <div class="row">
          <button type="button" class="btn btn-ghost btn-sm" data-zone-duplicate>Duplicar</button>
          <button type="button" class="btn btn-danger btn-sm" data-zone-delete>Eliminar sector</button>
          <button type="button" class="btn btn-ghost btn-sm" data-deselect>Listo</button>
        </div>
      </form>`;
    const form = $("[data-zone-form]", editor);
    form.addEventListener("input", (e) => {
      if (e.target.name !== "name") return;
      zone.name = e.target.value;
      const label = canvas.querySelector(`[data-zone="${CSS.escape(zone.id)}"] .map-zone-name`);
      if (label) label.textContent = zone.name;
      markDirty();
    });
    form.elements.kind.addEventListener("change", (e) => {
      // Si el nombre seguía siendo el del tipo anterior, se actualiza al nuevo.
      if (zone.name.trim() === (ZONE_KINDS[zone.kind]?.label ?? "")) zone.name = ZONE_KINDS[e.target.value].label;
      zone.kind = e.target.value;
      markDirty();
      renderCanvas();
      renderEditor();
    });
    form.addEventListener("submit", (e) => e.preventDefault());
  };

  const nextLabel = () => {
    const nums = d.tables.map((t) => Number((t.label.match(/(\d+)\s*$/) ?? [])[1])).filter(Number.isFinite);
    const prefix = d.tables.at(-1)?.label.match(/^(.*?)(\d+)\s*$/)?.[1] ?? "M";
    let n = (nums.length ? Math.max(...nums) : 0) + 1;
    while (d.tables.some((t) => t.floorId === d.floorId && t.label.toLowerCase() === `${prefix}${n}`.toLowerCase())) n++;
    return `${prefix}${n}`;
  };

  const addTable = (base = null) => {
    if (!d.floorId) return toast("Primero agregá un piso", "warning");
    const ref = base ?? d.tables.filter((t) => t.floorId === d.floorId).at(-1) ?? d.tables.at(-1);
    let posX = base ? Math.min(96, base.posX + 6) : 50;
    let posY = base ? base.posY : 55;
    while (d.tables.some((t) => t.floorId === d.floorId && Math.abs(t.posX - posX) < 4 && Math.abs(t.posY - posY) < 4)) {
      posX = posX + 6 > 96 ? 6 : posX + 6;
      if (posX === 6) posY = posY + 8 > 94 ? 10 : posY + 8;
    }
    const t = {
      key: `k${++keySeq}`,
      id: null,
      floorId: d.floorId,
      label: nextLabel(),
      capacity: ref?.capacity ?? 6,
      price: ref?.price ?? 100000,
      depositPercent: ref?.depositPercent ?? 20,
      consumptionPercent: ref?.consumptionPercent ?? 100,
      posX,
      posY,
      locked: false,
    };
    d.tables.push(t);
    markDirty();
    renderCanvas();
    renderFloors();
    select(t.key);
  };

  // Drag & drop con Pointer Events (mouse, touch y lápiz).
  let drag = null;
  canvas.addEventListener("pointerdown", (e) => {
    const el = e.target.closest(".map-table");
    if (!el) {
      const zoneEl = e.target.closest(".map-zone");
      if (!zoneEl) {
        if (e.target === canvas) select(null);
        return;
      }
      // Sector: el tirador redimensiona; el resto del sector lo mueve.
      e.preventDefault();
      const zone = floorZones().find((z) => z.id === zoneEl.dataset.zone);
      if (!zone) return;
      const rect = canvas.getBoundingClientRect();
      const px = ((e.clientX - rect.left) / rect.width) * 100;
      const py = ((e.clientY - rect.top) / rect.height) * 100;
      drag = {
        zone,
        el: zoneEl,
        mode: e.target.closest("[data-zone-handle]") ? "resize" : "move",
        x: e.clientX,
        y: e.clientY,
        // Para mover: distancia del puntero a la esquina; para redimensionar: tamaño inicial.
        offX: px - zone.x,
        offY: py - zone.y,
        startW: zone.w,
        startH: zone.h,
        startPx: px,
        startPy: py,
        moved: false,
        rect,
      };
      zoneEl.setPointerCapture(e.pointerId);
      zoneEl.classList.add("is-dragging");
      return;
    }
    e.preventDefault();
    const t = d.tables.find((x) => x.key === el.dataset.key);
    drag = { t, el, x: e.clientX, y: e.clientY, moved: false, rect: canvas.getBoundingClientRect() };
    el.setPointerCapture(e.pointerId);
    el.classList.add("is-dragging");
  });
  canvas.addEventListener("pointermove", (e) => {
    if (!drag) return;
    if (!drag.moved && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 4) return;
    drag.moved = true;
    if (drag.zone) {
      const px = ((e.clientX - drag.rect.left) / drag.rect.width) * 100;
      const py = ((e.clientY - drag.rect.top) / drag.rect.height) * 100;
      const next =
        drag.mode === "resize"
          ? clampZone({ ...drag.zone, w: Math.min(100 - drag.zone.x, drag.startW + px - drag.startPx), h: Math.min(100 - drag.zone.y, drag.startH + py - drag.startPy) })
          : clampZone({ ...drag.zone, x: px - drag.offX, y: py - drag.offY });
      Object.assign(drag.zone, { x: next.x, y: next.y, w: next.w, h: next.h });
      placeZoneNode(drag.zone);
      return;
    }
    const x = Math.min(97, Math.max(3, ((e.clientX - drag.rect.left) / drag.rect.width) * 100));
    const y = Math.min(97, Math.max(3, ((e.clientY - drag.rect.top) / drag.rect.height) * 100));
    drag.t.posX = Math.round(x * 10) / 10;
    drag.t.posY = Math.round(y * 10) / 10;
    drag.el.style.left = `${drag.t.posX}%`;
    drag.el.style.top = `${drag.t.posY}%`;
  });
  const endDrag = () => {
    if (!drag) return;
    drag.el.classList.remove("is-dragging");
    if (drag.moved) markDirty();
    if (drag.zone) {
      const id = drag.zone.id;
      drag = null;
      if (id !== d.selectedZone) selectZone(id);
      return;
    }
    const key = drag.t.key;
    drag = null;
    select(key);
  };
  canvas.addEventListener("pointerup", endDrag);
  canvas.addEventListener("pointercancel", endDrag);
  canvas.addEventListener("keydown", (e) => {
    const step = e.shiftKey ? 5 : 1;
    const moves = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    const zone = currentZone();
    if (zone) {
      if (moves[e.key]) {
        e.preventDefault();
        Object.assign(zone, clampZone({ ...zone, x: zone.x + moves[e.key][0], y: zone.y + moves[e.key][1] }));
        placeZoneNode(zone);
        markDirty();
      }
      if ((e.key === "Delete" || e.key === "Backspace") && document.activeElement === canvas) {
        e.preventDefault();
        deleteZone(zone.id);
      }
      return;
    }
    const t = d.tables.find((x) => x.key === d.selected);
    if (!t) return;
    if (moves[e.key]) {
      e.preventDefault();
      t.posX = Math.min(97, Math.max(3, t.posX + moves[e.key][0]));
      t.posY = Math.min(97, Math.max(3, t.posY + moves[e.key][1]));
      markDirty();
      renderCanvas();
      renderEditor();
    }
    if ((e.key === "Delete" || e.key === "Backspace") && !t.locked && document.activeElement === canvas) {
      e.preventDefault();
      d.tables = d.tables.filter((x) => x.key !== t.key);
      markDirty();
      select(null);
      renderCanvas();
      renderFloors();
    }
  });

  const reloadFromServer = async () => {
    const [fr, tr] = await Promise.all([api.get(`/api/events/${event.id}/floors`), api.get(`/api/events/${event.id}/tables`)]);
    d.floors = fr.floors;
    d.tables = [...tr.floors.flatMap((f) => f.tables), ...(tr.unassignedTables ?? [])].map(toLocal);
    d.zones = zonesByFloor(fr.floors);
    if (!d.floors.some((f) => f.id === d.floorId)) d.floorId = d.floors[0]?.id ?? null;
    d.selected = null;
    d.selectedZone = null;
    d.dirty = false;
    renderAll();
    await onMapChanged?.();
  };

  const save = async (btn) => {
    const problems = [];
    d.tables.forEach((t) => {
      if (!String(t.label).trim()) problems.push("Hay una mesa sin etiqueta");
      if (!(Number(t.price) > 0)) problems.push(`Mesa ${t.label}: el precio debe ser mayor a 0`);
      if (!(Number.isInteger(Number(t.capacity)) && t.capacity >= 1 && t.capacity <= 50)) problems.push(`Mesa ${t.label}: capacidad entre 1 y 50`);
      if (!(t.depositPercent >= 0 && t.depositPercent <= 100) || !(t.consumptionPercent >= 0 && t.consumptionPercent <= 100)) problems.push(`Mesa ${t.label}: porcentajes entre 0 y 100`);
      if (!t.floorId) problems.push(`Mesa ${t.label}: no tiene piso`);
    });
    const keys = d.tables.map((t) => `${t.floorId}|${String(t.label).trim().toLowerCase()}`);
    const dup = keys.find((k, i) => keys.indexOf(k) !== i);
    if (dup) problems.push(`Hay dos mesas "${dup.split("|")[1]}" en el mismo piso`);
    if (Object.values(d.zones).some((zones) => zones.some((z) => !String(z.name).trim()))) problems.push("Hay un sector sin nombre");
    if (problems.length) return toast(problems[0], "warning", 5000);

    await withLoading(btn, async () => {
      try {
        const payload = d.tables.map((t) => ({
          ...(t.id ? { id: t.id } : {}),
          floorId: t.floorId,
          label: String(t.label).trim(),
          capacity: Number(t.capacity),
          price: Number(t.price),
          depositPercent: Math.round(Number(t.depositPercent)),
          consumptionPercent: Math.round(Number(t.consumptionPercent)),
          posX: Math.round(Number(t.posX) * 10) / 10,
          posY: Math.round(Number(t.posY) * 10) / 10,
        }));
        const floors = d.floors.map((f) => ({
          id: f.id,
          zones: (d.zones[f.id] ?? []).map((z) => {
            const { id, kind, name, x, y, w, h } = clampZone(z);
            return { id, kind, name: String(name).trim(), x, y, w, h };
          }),
        }));
        const res = await api.post(`/api/events/${event.id}/tables/bulk`, { tables: payload, floors });
        toast(`Layout guardado: ${res.tables.length} mesas${res.deleted ? `, ${res.deleted} eliminadas` : ""}`, "success");
        await reloadFromServer();
      } catch (error) {
        const blocked = error.body?.details?.tables;
        toast(blocked?.length ? `${error.message}: ${blocked.join(", ")}` : error.message, "error", 7000);
      }
    });
  };

  // ── Plantillas de sectores ──
  const templatePreview = (tpl) =>
    `<div class="map-canvas zone-preview">${zonesHtml(tpl.zones)}${tpl.tables
      .map((t) => `<i class="zone-preview-dot" style="left:${t.posX}%;top:${t.posY}%"></i>`)
      .join("")}</div>`;

  const openTemplatePicker = (floor) => {
    const hasTables = d.tables.some((t) => t.floorId === floor.id);
    const modal = openModal({
      title: `Plantilla para ${floor.name}`,
      size: "lg",
      content: `
        <p class="muted small">Elegí una base y después mové, agrandá o renombrá cada sector para que se parezca a tu boliche.</p>
        <label class="row" style="gap:8px;margin:10px 0">
          <input type="checkbox" data-tpl-tables ${hasTables ? "disabled" : "checked"} />
          <span>Agregar mesas sugeridas${hasTables ? ' <span class="muted small">(este piso ya tiene mesas)</span>' : ""}</span>
        </label>
        <div class="template-grid">
          ${FLOOR_TEMPLATES.map(
            (tpl) => `<button type="button" class="template-card" data-tpl="${tpl.id}">
              ${templatePreview(tpl)}
              <strong>${escapeHtml(tpl.name)}</strong>
              <span class="muted small">${escapeHtml(tpl.description)}</span>
            </button>`,
          ).join("")}
        </div>`,
    });
    modal.body.addEventListener("click", async (e) => {
      const card = e.target.closest("[data-tpl]");
      if (!card) return;
      const tpl = FLOOR_TEMPLATES.find((x) => x.id === card.dataset.tpl);
      const withTables = $("[data-tpl-tables]", modal.body).checked && !hasTables;
      if ((d.zones[floor.id] ?? []).length) {
        const ok = await confirmDialog({
          title: "Reemplazar sectores",
          message: `<p>Esto reemplaza los sectores de <strong>${escapeHtml(floor.name)}</strong>. ¿Seguimos?</p>`,
          confirmText: "Usar plantilla",
        });
        if (!ok) return;
      }
      applyTemplate(floor, tpl, withTables);
      modal.close();
    });
  };

  const applyTemplate = (floor, tpl, withTables) => {
    d.zones[floor.id] = tpl.zones.map((z) => clampZone({ ...z, id: newZoneId() }));
    if (withTables) {
      for (const s of tpl.tables) {
        d.tables.push({
          key: `k${++keySeq}`,
          id: null,
          floorId: floor.id,
          label: s.label,
          capacity: s.capacity,
          price: 100000,
          depositPercent: 20,
          consumptionPercent: 100,
          posX: s.posX,
          posY: s.posY,
          locked: false,
        });
      }
    }
    d.floorId = floor.id;
    d.selected = null;
    d.selectedZone = null;
    markDirty();
    renderAll();
    toast(`Plantilla "${tpl.name}" aplicada. Guardá el layout para conservarla.`, "success", 5000);
  };

  // ── Copiar el mapa de otro evento del boliche ──
  const openCopyLayout = async () => {
    const modal = openModal({ title: "Copiar mapa de otro evento", size: "md", content: skeleton(3) });
    let sources;
    try {
      sources = (await api.get(`/api/events/${event.id}/layout/sources`)).events;
    } catch (error) {
      modal.close();
      return toastError(error);
    }
    modal.body.innerHTML = sources.length
      ? `<p class="muted small">Se copian los pisos, el plano, los sectores y las mesas. Reemplaza el mapa actual de este evento.</p>
         <div class="stack" style="margin-top:10px">${sources
           .map(
             (s) => `<div class="list-item row-between">
               <div><strong>${escapeHtml(s.name)}</strong><br /><span class="muted small">${escapeHtml(formatDay(s.date))} · ${s.floorsCount} piso${s.floorsCount === 1 ? "" : "s"} · ${s.tablesCount} mesas · ${s.zonesCount} sectores</span></div>
               <button class="btn btn-primary btn-sm" data-copy-from="${s.id}">Copiar</button>
             </div>`,
           )
           .join("")}</div>`
      : emptyState("No hay otros eventos de este boliche con mapa", "Cuando armes el mapa de un evento, lo vas a poder copiar desde acá.");
    modal.body.addEventListener("click", async (e) => {
      const btn = e.target.closest("[data-copy-from]");
      if (!btn) return;
      const source = sources.find((s) => s.id === btn.dataset.copyFrom);
      const ok = await confirmDialog({
        title: "Reemplazar el mapa",
        message: `<p>Se reemplaza el mapa de este evento por el de <strong>${escapeHtml(source.name)}</strong>.${d.dirty ? " <strong>Tenés cambios sin guardar que se van a perder.</strong>" : ""}</p>`,
        confirmText: "Copiar mapa",
        danger: d.dirty,
      });
      if (!ok) return;
      await withLoading(btn, async () => {
        try {
          await api.post(`/api/events/${event.id}/layout/copy`, { sourceEventId: source.id });
          modal.close();
          toast(`Mapa copiado de ${source.name}`, "success");
          d.floorId = null;
          await reloadFromServer();
        } catch (error) {
          toast(error.message, "error", 7000);
        }
      });
    });
  };

  box.addEventListener("click", async (e) => {
    const floorTab = e.target.closest("[data-floor-tab]");
    if (floorTab) {
      d.floorId = floorTab.dataset.floorTab;
      d.selected = null;
      d.selectedZone = null;
      renderFloorTabs();
      renderCanvas();
      renderEditor();
      return;
    }
    if (e.target.closest("[data-add-table]")) return addTable();
    if (e.target.closest("[data-add-zone]")) return addZone();
    if (e.target.closest("[data-zone-duplicate]")) return addZone(currentZone());
    if (e.target.closest("[data-zone-delete]")) return d.selectedZone && deleteZone(d.selectedZone);
    if (e.target.closest("[data-copy-layout]")) return openCopyLayout();
    if (e.target.closest("[data-duplicate]")) return addTable(d.tables.find((t) => t.key === d.selected));
    if (e.target.closest("[data-deselect]")) return select(null);
    if (e.target.closest("[data-delete-table]")) {
      const t = d.tables.find((x) => x.key === d.selected);
      if (!t || t.locked) return;
      d.tables = d.tables.filter((x) => x.key !== t.key);
      markDirty();
      select(null);
      renderCanvas();
      renderFloors();
      return;
    }
    if (e.target.closest("[data-save]")) return save(e.target.closest("[data-save]"));
    if (e.target.closest("[data-discard]")) {
      const ok = await confirmDialog({ title: "Descartar cambios", message: "<p>Se vuelve al último layout guardado.</p>", confirmText: "Descartar", danger: true });
      if (ok) await reloadFromServer();
      return;
    }

    // Pisos
    if (e.target.closest("[data-add-floor]")) {
      if (d.floors.length >= MAX_FLOORS) return toast(`Máximo ${MAX_FLOORS} pisos por evento`, "warning");
      const modal = openModal({
        title: "Nuevo piso",
        size: "sm",
        content: `<form data-new-floor><label class="field"><span>Nombre</span><input name="name" maxlength="60" required placeholder="Ej: VIP Terraza" /></label><button class="btn btn-primary btn-block" type="submit">Agregar piso</button></form>`,
      });
      const f = $("form", modal.body);
      f.elements.name.focus();
      f.addEventListener("submit", async (ev) => {
        ev.preventDefault();
        const name = f.elements.name.value.trim();
        if (!name) return;
        await withLoading(f.querySelector("button"), async () => {
          try {
            const { floor } = await api.post(`/api/events/${event.id}/floors`, { name });
            d.floors.push(floor);
            d.floors.sort((a, b) => a.floorIndex - b.floorIndex);
            d.zones[floor.id] = [];
            d.floorId = floor.id;
            d.selected = null;
            d.selectedZone = null;
            modal.close();
            toast(`Piso ${floor.floorIndex} agregado`, "success");
            renderAll();
          } catch (error) {
            toastError(error);
          }
        });
      });
      return;
    }
    const card = e.target.closest("[data-floor]");
    if (!card) return;
    const floor = d.floors.find((f) => f.id === card.dataset.floor);
    if (e.target.closest("[data-floor-template]")) return openTemplatePicker(floor);
    if (e.target.closest("[data-floor-bg]")) {
      const dataUrl = await openImageCropper({ aspect: 4 / 3, outputWidth: 1400, title: `Plano de ${floor.name} (4:3)` });
      if (!dataUrl) return;
      try {
        toast("Subiendo plano…", "info");
        const url = await uploadImage(dataUrl);
        const { floor: updated } = await api.patch(`/api/events/${event.id}/floors/${floor.id}`, { backgroundImage: url });
        Object.assign(floor, updated);
        toast("Plano actualizado", "success");
        renderFloors();
        renderCanvas();
      } catch (error) {
        toastError(error);
      }
      return;
    }
    if (e.target.closest("[data-floor-bg-remove]")) {
      try {
        const { floor: updated } = await api.patch(`/api/events/${event.id}/floors/${floor.id}`, { backgroundImage: null });
        Object.assign(floor, updated);
        renderFloors();
        renderCanvas();
      } catch (error) {
        toastError(error);
      }
      return;
    }
    if (e.target.closest("[data-floor-delete]")) {
      if (d.dirty) return toast("Guardá o descartá los cambios del mapa antes de eliminar un piso", "warning", 5000);
      const count = d.tables.filter((t) => t.floorId === floor.id).length;
      const ok = await confirmDialog({
        title: `Eliminar ${floor.name}`,
        message: `<p>Se elimina el piso${count ? ` y sus <strong>${count} mesas</strong> sin reservas` : ""}. No se puede deshacer.</p>`,
        confirmText: "Eliminar piso",
        danger: true,
      });
      if (!ok) return;
      try {
        await api.del(`/api/events/${event.id}/floors/${floor.id}`);
        toast("Piso eliminado", "success");
        await reloadFromServer();
      } catch (error) {
        toastError(error);
      }
    }
  });

  // Renombrar piso al salir del campo o con Enter.
  box.addEventListener("change", async (e) => {
    if (!e.target.matches("[data-floor-name]")) return;
    const floor = d.floors.find((f) => f.id === e.target.closest("[data-floor]").dataset.floor);
    const name = e.target.value.trim();
    if (!name || name === floor.name) return (e.target.value = floor.name);
    try {
      const { floor: updated } = await api.patch(`/api/events/${event.id}/floors/${floor.id}`, { name });
      Object.assign(floor, updated);
      toast("Piso renombrado", "success");
      renderFloorTabs();
    } catch (error) {
      e.target.value = floor.name;
      toastError(error);
    }
  });
  box.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && e.target.matches("[data-floor-name]")) e.target.blur();
  });

  const renderAll = () => {
    renderFloors();
    renderFloorTabs();
    renderCanvas();
    renderEditor();
    renderDirty();
  };
  renderAll();
}

// ── Carta de botellas ──
async function renderMenu(box, event) {
  const { products } = await api.get(`/api/events/${event.id}/products`);
  const categories = [...new Set(products.map((p) => p.category))];
  box.innerHTML = `
    <div class="layout-split">
      <section>
        ${
          products.length
            ? `<div class="table-wrap"><table class="data-table">
                <thead><tr><th>Producto</th><th>Categoría</th><th>Alcance</th><th class="num">Precio</th><th class="num">Stock</th><th></th></tr></thead>
                <tbody>${products
                  .map(
                    (p) => `<tr>
                      <td><strong>${escapeHtml(p.name)}</strong>${p.description ? `<div class="tiny muted">${escapeHtml(p.description)}</div>` : ""}</td>
                      <td>${escapeHtml(p.category)}</td>
                      <td>${p.eventId ? '<span class="badge badge-violet">Esta noche</span>' : '<span class="badge badge-muted">General</span>'}</td>
                      <td class="num">${formatARS(p.price)}</td>
                      <td class="num">${p.stock > 0 ? formatNumber(p.stock) : '<span class="badge badge-danger">Sin stock</span>'}</td>
                      <td class="num"><button class="btn btn-ghost btn-sm" data-edit-product="${p.id}">Editar</button> <button class="btn btn-ghost btn-sm" data-delete-product="${p.id}" aria-label="Eliminar">🗑</button></td>
                    </tr>`,
                  )
                  .join("")}</tbody></table></div>
               <p class="tiny muted" style="margin-top:8px">Los productos «General» aparecen en la carta de todas las noches del boliche; editarlos los cambia en todas.</p>`
            : emptyState("La carta está vacía", "Agregá botellas y tragos para que los clientes vean precios de referencia.")
        }
      </section>
      <form class="card stack" data-product-form novalidate>
        <h3 style="margin:0">Agregar producto</h3>
        <label class="field"><span>Categoría</span><input name="category" list="product-categories" maxlength="40" required placeholder="Ej: Champagne" /></label>
        <datalist id="product-categories">${[...new Set([...categories, "Champagne", "Vodka", "Whisky", "Gin", "Espumante", "Sin alcohol"])].map((c) => `<option value="${escapeHtml(c)}"></option>`).join("")}</datalist>
        <label class="field"><span>Nombre</span><input name="name" maxlength="80" required /></label>
        <label class="field"><span>Descripción (opcional)</span><input name="description" maxlength="500" /></label>
        <div class="grid grid-2">
          <label class="field"><span>Precio (ARS)</span><input name="price" type="number" min="1" step="100" required /></label>
          <label class="field"><span>Stock</span><input name="stock" type="number" min="0" step="1" value="20" required /></label>
        </div>
        <label class="switch"><span>Solo para esta noche<br /><span class="muted tiny">Apagado: queda en la carta general del boliche.</span></span><input type="checkbox" name="eventOnly" checked /></label>
        <button class="btn btn-primary btn-block" type="submit">Agregar a la carta</button>
      </form>
    </div>`;

  const reload = () => renderMenu(freshBox(box), event);
  const readForm = (f, withScope) => {
    const body = {
      category: f.category.value.trim(),
      name: f.name.value.trim(),
      description: f.description.value.trim() || null,
      price: Number(f.price.value),
      stock: Number(f.stock.value),
    };
    if (withScope) body.eventOnly = f.eventOnly.checked;
    if (body.category.length < 2 || body.name.length < 2) return toast("Completá categoría y nombre (mínimo 2 letras)", "warning"), null;
    if (!(body.price > 0)) return toast("El precio debe ser mayor a 0", "warning"), null;
    if (!(Number.isInteger(body.stock) && body.stock >= 0)) return toast("El stock debe ser un número entero", "warning"), null;
    return body;
  };

  $("[data-product-form]", box).addEventListener("submit", async (e) => {
    e.preventDefault();
    const body = readForm(e.currentTarget.elements, true);
    if (!body) return;
    await withLoading(e.currentTarget.querySelector("button"), async () => {
      try {
        await api.post(`/api/events/${event.id}/products`, body);
        toast("Producto agregado", "success");
        reload();
      } catch (error) {
        toastError(error);
      }
    });
  });

  box.addEventListener("click", async (e) => {
    const del = e.target.closest("[data-delete-product]");
    if (del) {
      const p = products.find((x) => x.id === del.dataset.deleteProduct);
      const ok = await confirmDialog({ title: "Eliminar producto", message: `<p>¿Quitar <strong>${escapeHtml(p.name)}</strong> de la carta?</p>`, confirmText: "Eliminar", danger: true });
      if (!ok) return;
      try {
        await api.del(`/api/events/${event.id}/products/${p.id}`);
        toast("Producto eliminado", "success");
        reload();
      } catch (error) {
        toastError(error);
      }
      return;
    }
    const edit = e.target.closest("[data-edit-product]");
    if (!edit) return;
    const p = products.find((x) => x.id === edit.dataset.editProduct);
    const modal = openModal({
      title: `Editar ${p.name}`,
      content: `<form class="stack" data-edit novalidate>
        <label class="field"><span>Categoría</span><input name="category" list="product-categories" maxlength="40" value="${escapeHtml(p.category)}" required /></label>
        <label class="field"><span>Nombre</span><input name="name" maxlength="80" value="${escapeHtml(p.name)}" required /></label>
        <label class="field"><span>Descripción</span><input name="description" maxlength="500" value="${escapeHtml(p.description ?? "")}" /></label>
        <div class="grid grid-2">
          <label class="field"><span>Precio (ARS)</span><input name="price" type="number" min="1" step="100" value="${Number(p.price)}" required /></label>
          <label class="field"><span>Stock</span><input name="stock" type="number" min="0" step="1" value="${p.stock}" required /></label>
        </div>
        ${p.eventId ? "" : '<p class="tiny muted">Producto general: el cambio se aplica a todas las noches.</p>'}
        <button class="btn btn-primary btn-block" type="submit">Guardar</button>
      </form>`,
    });
    $("[data-edit]", modal.body).addEventListener("submit", async (ev) => {
      ev.preventDefault();
      const body = readForm(ev.currentTarget.elements, false);
      if (!body) return;
      await withLoading(ev.currentTarget.querySelector("button"), async () => {
        try {
          await api.patch(`/api/events/${event.id}/products/${p.id}`, body);
          modal.close();
          toast("Producto actualizado", "success");
          reload();
        } catch (error) {
          toastError(error);
        }
      });
    });
  });
}

// ═════════════════════════════ 4. Equipo ═════════════════════════════

async function renderTeam(root) {
  root.innerHTML = `
    <div class="grid grid-2" style="margin-bottom:18px">
      <section class="card stack">
        <h3 style="margin:0">Invitar al equipo</h3>
        <p class="muted small" style="margin:0">Generá un código y compartilo. Quien lo use (con su cuenta) queda vinculado a ${escapeHtml(state.club.name)} con el rol elegido.</p>
        <div class="segmented" data-role-pick>
          <button data-role="STAFF" class="is-active">Publi / RRPP</button>
          <button data-role="PUERTA">Puerta</button>
        </div>
        <label class="field"><span>Usos máximos del código</span><input class="input" type="number" min="1" max="500" value="5" data-max-uses /></label>
        <button class="btn btn-primary btn-block" data-generate>Generar código de invitación</button>
        <div data-result></div>
      </section>
      <section class="card">
        <h3>Códigos generados</h3>
        <div data-invites>${skeleton(1)}</div>
      </section>
    </div>
    <section class="card">
      <h3>Integrantes vinculados</h3>
      <div data-members>${skeleton(1)}</div>
    </section>`;

  let role = "STAFF";
  const roleName = (r) => (r === "PUERTA" ? "Puerta" : "Publi / RRPP");

  const inviteBlock = (invite) => {
    const link = inviteLink(invite.code);
    const msg = `Te invito a sumarte al equipo de ${state.club.name} en Kluby como ${roleName(invite.role)}: ${link}`;
    return `<div class="alert alert-success stack" style="margin-top:6px">
      <div class="row-between"><span class="ticket-code" style="font-size:1.3rem">${escapeHtml(invite.code)}</span><span class="badge badge-violet">${roleName(invite.role)}</span></div>
      <span class="invite-link">${escapeHtml(link)}</span>
      <div class="row">
        <button class="btn btn-ghost btn-sm" data-copy="${escapeHtml(link)}">Copiar link</button>
        <a class="btn btn-whatsapp btn-sm" href="https://wa.me/?text=${encodeURIComponent(msg)}" target="_blank" rel="noopener">WhatsApp</a>
      </div>
    </div>`;
  };

  const loadInvites = async () => {
    const box = $("[data-invites]", root);
    try {
      const { invites } = await api.get(`/api/invites/team-invites?clubId=${state.club.id}`);
      box.innerHTML = invites.length
        ? `<div class="list">${invites
            .map(
              (i) => `<div class="list-item">
                <div class="grow">
                  <strong class="ticket-code" style="font-size:1rem">${escapeHtml(i.code)}</strong>
                  <div class="row" style="gap:4px;margin-top:4px">
                    <span class="badge badge-violet">${roleName(i.role)}</span>
                    <span class="badge badge-muted">${i.useCount}/${i.maxUses} usos</span>
                    ${i.isActive && i.useCount < i.maxUses ? '<span class="badge badge-success">Activo</span>' : '<span class="badge badge-danger">Inactivo</span>'}
                  </div>
                </div>
                <button class="btn btn-ghost btn-sm" data-copy="${escapeHtml(inviteLink(i.code))}">Copiar link</button>
                ${i.isActive ? `<button class="btn btn-ghost btn-sm" data-deactivate-invite="${i.id}">Desactivar</button>` : ""}
              </div>`,
            )
            .join("")}</div>`
        : '<p class="muted">Todavía no generaste códigos.</p>';
    } catch (error) {
      box.innerHTML = emptyState("No pudimos cargar los códigos", error.message);
    }
  };

  const loadMembers = async () => {
    const box = $("[data-members]", root);
    try {
      const { members } = await api.get(`/api/clubs/${state.club.id}/members`);
      box.innerHTML = members.length
        ? `<div class="table-wrap"><table class="data-table">
            <thead><tr><th>Integrante</th><th>Email</th><th>Teléfono</th><th>Rol</th><th>Activo</th></tr></thead>
            <tbody>${members
              .map(
                (m) => `<tr data-member="${m.id}">
                  <td><div class="row" style="gap:8px;flex-wrap:nowrap">${avatarHtml(m.user)}<strong>${escapeHtml(m.user.fullName)}</strong></div></td>
                  <td>${escapeHtml(m.user.email)}</td>
                  <td>${escapeHtml(m.user.phone ?? "")}</td>
                  <td><select class="select" data-member-role style="min-height:36px;padding:4px 10px"><option value="STAFF" ${m.role === "STAFF" ? "selected" : ""}>Publi / RRPP</option><option value="PUERTA" ${m.role === "PUERTA" ? "selected" : ""}>Puerta</option></select></td>
                  <td><label class="switch"><span class="sr-only">Activo</span><input type="checkbox" data-member-active ${m.isActive ? "checked" : ""} /></label></td>
                </tr>`,
              )
              .join("")}</tbody></table></div>`
        : '<p class="muted">Todavía no hay integrantes. Compartí un código de invitación.</p>';
    } catch (error) {
      box.innerHTML = emptyState("No pudimos cargar el equipo", error.message);
    }
  };

  root.addEventListener("click", async (e) => {
    const r = e.target.closest("[data-role]");
    if (r) {
      role = r.dataset.role;
      $$("[data-role]", root).forEach((b) => b.classList.toggle("is-active", b === r));
      return;
    }
    const copy = e.target.closest("[data-copy]");
    if (copy) return copyText(copy.dataset.copy, "Link copiado");
    if (e.target.closest("[data-generate]")) {
      const maxUses = Number($("[data-max-uses]", root).value);
      if (!(Number.isInteger(maxUses) && maxUses >= 1 && maxUses <= 500)) return toast("Usos máximos: entre 1 y 500", "warning");
      await withLoading(e.target.closest("button"), async () => {
        try {
          const { invite } = await api.post("/api/invites/team-invites", { clubId: state.club.id, role, maxUses });
          $("[data-result]", root).innerHTML = inviteBlock(invite);
          toast("Código generado", "success");
          loadInvites();
        } catch (error) {
          toastError(error);
        }
      });
      return;
    }
    const deact = e.target.closest("[data-deactivate-invite]");
    if (deact) {
      try {
        await api.del(`/api/invites/team-invites/${deact.dataset.deactivateInvite}`);
        toast("Código desactivado", "info");
        loadInvites();
      } catch (error) {
        toastError(error);
      }
    }
  });

  root.addEventListener("change", async (e) => {
    const row = e.target.closest("[data-member]");
    if (!row) return;
    const body = e.target.matches("[data-member-role]") ? { role: e.target.value } : e.target.matches("[data-member-active]") ? { isActive: e.target.checked } : null;
    if (!body) return;
    try {
      await api.patch(`/api/clubs/${state.club.id}/members/${row.dataset.member}`, body);
      toast("Integrante actualizado", "success");
    } catch (error) {
      toastError(error);
      loadMembers();
    }
  });

  await Promise.all([loadInvites(), loadMembers()]);
}

// ═════════════════════════════ 5. Facturación ═════════════════════════════

async function renderBilling(root) {
  const now = new Date(Date.now() - 3 * 3_600_000);
  let year = now.getUTCFullYear();
  let month = now.getUTCMonth() + 1;
  let data = null;
  const years = [year - 2, year - 1, year, year + 1];
  root.innerHTML = `
    <div class="toolbar">
      <label class="field"><span>Mes</span><select class="select" data-month>${MONTHS.map((m, i) => `<option value="${i + 1}" ${i + 1 === month ? "selected" : ""}>${m}</option>`).join("")}</select></label>
      <label class="field"><span>Año</span><select class="select" data-year>${years.map((y) => `<option value="${y}" ${y === year ? "selected" : ""}>${y}</option>`).join("")}</select></label>
      <span class="grow"></span>
      <button class="btn btn-ghost btn-sm" data-csv>⬇ Exportar CSV</button>
    </div>
    <div data-body>${skeleton(1)}</div>`;

  const load = async () => {
    const body = $("[data-body]", root);
    body.innerHTML = skeleton(1);
    try {
      data = await api.get(`/api/clubs/${state.club.id}/billing?year=${year}&month=${month}`);
      const t = data.totals;
      body.innerHTML = `
        <div class="kpis">
          ${kpi("Ingresos brutos", formatARS(t.gross), { tone: "violet", hint: `${t.payments} cobros aprobados` })}
          ${kpi("Reintegros", formatARS(t.refunds), { tone: t.refunds ? "red" : "", hint: "Devoluciones por cancelación" })}
          ${kpi(`Comisión Kluby (${data.commissionPercent}%)`, formatARS(t.commission), { hint: `Plan ${data.plan === "PREMIUM" ? "Premium" : "Básico"}` })}
          ${kpi("Neto a liquidar", formatARS(t.net), { tone: "gold", hint: "Bruto − reintegros − comisión" })}
        </div>
        <p class="tiny muted">${MONTHS[month - 1]} ${year} · La comisión se calcula sobre cada cobro con la tasa del plan vigente al momento del pago; los reintegros descuentan su parte de comisión.</p>
        ${
          data.transactions.length
            ? `<div class="table-wrap" style="margin-top:12px"><table class="data-table">
                <thead><tr><th>Fecha</th><th>Evento</th><th>Mesa</th><th>Reserva</th><th>Concepto</th><th>Medio</th><th class="num">Monto</th><th class="num">Comisión</th><th class="num">Neto</th></tr></thead>
                <tbody>${data.transactions
                  .map((p) => {
                    const sign = p.type === "REFUND" ? "− " : "";
                    return `<tr>
                      <td class="small">${formatDateTime(p.createdAt)}</td>
                      <td>${escapeHtml(p.eventName)}<div class="tiny muted">${formatDay(p.eventDate)}</div></td>
                      <td>${escapeHtml(p.tableLabel)}</td>
                      <td><code>${escapeHtml(p.reservationCode)}</code></td>
                      <td>${p.type === "REFUND" ? '<span class="badge badge-danger">Reintegro</span>' : `<span class="badge badge-muted">${paymentLabel(p)}</span>`}${p.payer === "GUEST" && p.type !== "REFUND" ? '<div class="tiny muted">Invitado</div>' : ""}</td>
                      <td class="small">${p.provider === "MERCADOPAGO" ? "Mercado Pago" : p.provider === "DEMO" ? "Pago directo" : escapeHtml(p.provider)}</td>
                      <td class="num">${sign}${formatARS(p.amount)}</td>
                      <td class="num">${sign}${formatARS(p.commissionAmount)}</td>
                      <td class="num"><strong>${sign}${formatARS(p.netToClub)}</strong></td>
                    </tr>`;
                  })
                  .join("")}</tbody>
                <tfoot><tr><td colspan="6">Totales del período</td><td class="num">${formatARS(t.grossAfterRefunds)}</td><td class="num">${formatARS(t.commission)}</td><td class="num">${formatARS(t.net)}</td></tr></tfoot>
              </table></div>`
            : emptyState("Sin movimientos en este mes", "Elegí otro período.")
        }`;
    } catch (error) {
      body.innerHTML = emptyState("No pudimos cargar la facturación", error.message);
    }
  };

  root.addEventListener("change", (e) => {
    if (e.target.matches("[data-month]")) month = Number(e.target.value);
    if (e.target.matches("[data-year]")) year = Number(e.target.value);
    load();
  });
  root.addEventListener("click", (e) => {
    if (!e.target.closest("[data-csv]") || !data) return;
    const rows = [
      ["Kluby · Facturación", data.clubName, `${MONTHS[month - 1]} ${year}`],
      ["Plan", data.plan, "Comisión %", data.commissionPercent],
      ["Ingresos brutos", csvNumber(data.totals.gross)],
      ["Reintegros", csvNumber(data.totals.refunds)],
      ["Comisión Kluby", csvNumber(data.totals.commission)],
      ["Neto a liquidar", csvNumber(data.totals.net)],
      [],
      ["Fecha", "Evento", "Fecha evento", "Mesa", "Reserva", "Concepto", "Pagador", "Medio", "Monto", "Comisión", "Neto"],
      ...data.transactions.map((p) => {
        const s = p.type === "REFUND" ? -1 : 1;
        return [
          new Date(p.createdAt).toLocaleString("es-AR", { timeZone: "America/Argentina/Buenos_Aires" }),
          p.eventName,
          arDateKey(p.eventDate),
          p.tableLabel,
          p.reservationCode,
          paymentLabel(p),
          p.payer === "GUEST" ? "Invitado" : "Anfitrión",
          p.provider,
          csvNumber(s * p.amount),
          csvNumber(s * p.commissionAmount),
          csvNumber(s * p.netToClub),
        ];
      }),
    ];
    downloadCsv(`kluby-facturacion-${state.club.name.replace(/\W+/g, "-").toLowerCase()}-${year}-${String(month).padStart(2, "0")}.csv`, rows);
  });
  await load();
}

// ═════════════════════════════ 6. Estadísticas BI (Premium) ═════════════════════════════

function premiumLock(root) {
  root.innerHTML = `
    <section class="premium-lock">
      <div class="lock-icon">🔒</div>
      <span class="plan-badge is-premium">★ PLAN PREMIUM</span>
      <h2 style="margin:12px 0 6px">Estadísticas BI para decidir con datos</h2>
      <p class="muted" style="max-width:520px;margin:0 auto">Tu boliche está en el Plan Básico. Activá Premium para ver cómo rinde cada noche y pagar menos comisión.</p>
      <ul>
        <li>Tasa de ocupación VIP, ticket promedio y mesas vendidas</li>
        <li>Gráficos de ventas por evento y ocupación por piso</li>
        <li>Comparador lado a lado entre dos eventos</li>
        <li>Exportación de reportes en CSV</li>
        <li>Comisión del 2% en lugar del 4%</li>
      </ul>
      <button class="btn btn-gold btn-lg" data-upgrade>★ Activar Premium ahora</button>
    </section>`;
}

const RANGES = [
  ["90", "Últimos 90 días"],
  ["365", "Últimos 12 meses"],
  ["year", "Este año"],
  ["all", "Todo (±12 meses)"],
];

function rangeParams(key) {
  const today = arDateKey();
  if (key === "all") return "";
  if (key === "year") return `?from=${today.slice(0, 4)}-01-01&to=${today}`;
  return `?from=${arDateKey(Date.now() - Number(key) * 86_400_000)}&to=${today}`;
}

async function renderStats(root) {
  if (!canSeeStats()) return premiumLock(root);
  let range = remember.get("stats-range") ?? "365";
  let data = null;
  root.innerHTML = `
    <div class="toolbar">
      <label class="field"><span>Período</span><select class="select" data-range>${RANGES.map(([k, v]) => `<option value="${k}" ${k === range ? "selected" : ""}>${v}</option>`).join("")}</select></label>
      <span class="grow"></span>
      ${isSuper() && !isPremium() ? '<span class="badge badge-warning">Vista de super admin (boliche en plan Básico)</span>' : ""}
      <button class="btn btn-ghost btn-sm" data-csv>⬇ Exportar CSV</button>
    </div>
    <div data-body>${skeleton(2)}</div>`;

  const load = async () => {
    const body = freshBox($("[data-body]", root));
    state.charts.forEach((c) => c.destroy());
    state.charts = [];
    body.innerHTML = skeleton(2);
    try {
      data = await api.get(`/api/clubs/${state.club.id}/reports/stats${rangeParams(range)}`);
    } catch (error) {
      if (error.status === 403 && error.body?.code === "PREMIUM_REQUIRED") {
        state.club.plan = "BASIC";
        renderHeader();
        return premiumLock(root);
      }
      body.innerHTML = emptyState("No pudimos cargar las estadísticas", error.message);
      return;
    }
    const k = data.kpis;
    const events = data.salesByEvent;
    const now = Date.now();
    const past = events.filter((e) => new Date(e.date).getTime() < now);
    const comparable = past.length >= 2 ? past : events;
    body.innerHTML = `
      <div class="kpis">
        ${kpi("Ocupación VIP", pct(k.occupancyPercent), { tone: "violet", hint: `${formatNumber(k.tablesSold)} de ${formatNumber(k.tablesOffered)} mesas` })}
        ${kpi("Ticket promedio", formatARS(k.averageTicket), { tone: "gold", hint: "Ingresos ÷ mesas vendidas" })}
        ${kpi("Mesas vendidas", formatNumber(k.tablesSold), { hint: `${formatNumber(k.events)} eventos` })}
        ${kpi("Ingresos totales", formatARS(k.revenue), { tone: "green", hint: k.refunds ? `Bruto ${formatARS(k.gross)} − reint. ${formatARS(k.refunds)}` : "Neto de reintegros" })}
      </div>
      <div class="kpis">
        ${kpi("Neto para el boliche", formatARS(k.net), { hint: `Comisión Kluby ${formatARS(k.commission)}` })}
        ${kpi("No-show", pct(k.noShowRate), { tone: k.noShowRate > 10 ? "red" : "", hint: "Reservas sin ingreso" })}
        ${kpi("Invitados Mesa Abierta", formatNumber(k.openTableGuests))}
        ${kpi("Eventos del período", formatNumber(k.events))}
      </div>
      ${
        events.length
          ? `<div class="grid grid-2" style="margin-bottom:18px">
              <section class="card"><h3>Ventas por evento</h3><div class="chart-box"><canvas data-chart-sales aria-label="Ventas por evento"></canvas></div></section>
              <section class="card"><h3>Ocupación por piso</h3><div class="chart-box"><canvas data-chart-floors aria-label="Ocupación por piso"></canvas></div></section>
            </div>
            <section class="card" style="margin-bottom:18px">
              <h3>Comparador de eventos</h3>
              <div class="toolbar">
                <label class="field grow"><span>Evento A</span><select class="select" data-cmp-a>${comparable.map((e, i) => `<option value="${e.eventId}" ${i === comparable.length - 2 ? "selected" : ""}>${escapeHtml(formatDay(e.date))} · ${escapeHtml(e.name)}</option>`).join("")}</select></label>
                <label class="field grow"><span>Evento B</span><select class="select" data-cmp-b>${comparable.map((e, i) => `<option value="${e.eventId}" ${i === comparable.length - 1 ? "selected" : ""}>${escapeHtml(formatDay(e.date))} · ${escapeHtml(e.name)}</option>`).join("")}</select></label>
                <button class="btn btn-primary" data-compare ${comparable.length < 2 ? "disabled" : ""}>Comparar</button>
              </div>
              <div data-compare-body>${comparable.length < 2 ? '<p class="muted">Necesitás al menos dos eventos en el período para comparar.</p>' : ""}</div>
            </section>
            <section class="card">
              <h3>Detalle por evento</h3>
              <div class="table-wrap"><table class="data-table">
                <thead><tr><th>Evento</th><th>Fecha</th><th class="num">Mesas</th><th class="num">Ocupación</th><th class="num">Ingresos</th><th class="num">Ticket prom.</th><th class="num">Mesas Abiertas</th><th class="num">No-shows</th></tr></thead>
                <tbody>${events
                  .map(
                    (e) => `<tr><td><strong>${escapeHtml(e.name)}</strong><div class="tiny muted">${escapeHtml(e.genre)}</div></td><td class="small">${formatDay(e.date)}</td>
                      <td class="num">${e.tablesSold}/${e.tablesOffered}</td><td class="num">${pct(e.occupancyPercent)}</td><td class="num">${formatARS(e.grossAfterRefunds)}</td>
                      <td class="num">${formatARS(e.averageTicket)}</td><td class="num">${e.openTables}</td><td class="num">${e.noShows}</td></tr>`,
                  )
                  .join("")}</tbody>
              </table></div>
            </section>`
          : emptyState("Sin eventos en el período", "Elegí un período más amplio.")
      }`;
    if (!events.length) return;
    drawCharts(body, data);
    if (comparable.length >= 2) runCompare(body);
  };

  const runCompare = async (body) => {
    const a = $("[data-cmp-a]", body).value;
    const b = $("[data-cmp-b]", body).value;
    const box = $("[data-compare-body]", body);
    if (a === b) {
      box.innerHTML = '<p class="muted">Elegí dos eventos distintos.</p>';
      return;
    }
    box.innerHTML = skeleton(1);
    try {
      const { events } = await api.get(`/api/clubs/${state.club.id}/reports/compare?eventA=${a}&eventB=${b}`);
      const [A, B] = events;
      const metrics = [
        ["Fecha", (e) => formatDay(e.date), null],
        ["Género", (e) => escapeHtml(e.genre), null],
        ["Mesas ofrecidas", (e) => formatNumber(e.tablesOffered), "tablesOffered"],
        ["Mesas vendidas", (e) => formatNumber(e.tablesSold), "tablesSold"],
        ["Ocupación", (e) => pct(e.occupancyPercent), "occupancyPercent"],
        ["Ingresos (neto de reintegros)", (e) => formatARS(e.grossAfterRefunds), "grossAfterRefunds"],
        ["Ticket promedio", (e) => formatARS(e.averageTicket), "averageTicket"],
        ["Neto para el boliche", (e) => formatARS(e.net), "net"],
        ["Mesas Abiertas", (e) => formatNumber(e.openTables), "openTables"],
        ["Invitados confirmados", (e) => formatNumber(e.guests), "guests"],
        ["No-shows", (e) => formatNumber(e.noShows), "-noShows"],
        ["Cancelaciones", (e) => formatNumber(e.cancelled), "-cancelled"],
      ];
      const better = (key, x, y) => {
        if (!key) return ["", ""];
        const lowerIsBetter = key.startsWith("-");
        const k2 = lowerIsBetter ? key.slice(1) : key;
        if (x[k2] === y[k2]) return ["", ""];
        const xWins = lowerIsBetter ? x[k2] < y[k2] : x[k2] > y[k2];
        return xWins ? ["is-better", ""] : ["", "is-better"];
      };
      box.innerHTML = `<div class="compare-grid">
        <div class="head">Métrica</div><div class="head">${escapeHtml(A.name)}</div><div class="head">${escapeHtml(B.name)}</div>
        ${metrics
          .map(([label, fmt, key]) => {
            const [ca, cb] = better(key, A, B);
            return `<div class="metric">${label}</div><div class="${ca}">${fmt(A)}</div><div class="${cb}">${fmt(B)}</div>`;
          })
          .join("")}
      </div>
      <p class="tiny muted" style="margin-top:8px">En verde, el mejor valor de cada métrica.</p>`;
    } catch (error) {
      box.innerHTML = emptyState("No pudimos comparar", error.message);
    }
  };

  root.addEventListener("change", (e) => {
    if (e.target.matches("[data-range]")) {
      range = e.target.value;
      remember.set("stats-range", range);
      load();
    }
  });
  root.addEventListener("click", (e) => {
    if (e.target.closest("[data-compare]")) return runCompare($("[data-body]", root));
    if (e.target.closest("[data-csv]") && data) exportStatsCsv(data, RANGES.find(([k]) => k === range)?.[1] ?? "");
  });
  await load();
}

async function drawCharts(body, data) {
  const salesCanvas = $("[data-chart-sales]", body);
  const floorsCanvas = $("[data-chart-floors]", body);
  try {
    await loadScript(CHART_JS);
  } catch {
    // Sin Chart.js (offline o CDN bloqueado): se muestran los datos como barras simples.
    salesCanvas.parentElement.innerHTML = fallbackBars(data.salesByEvent.map((e) => [e.name, e.grossAfterRefunds, formatARS(e.grossAfterRefunds)]));
    floorsCanvas.parentElement.innerHTML = fallbackBars(data.occupancyByFloor.map((f) => [f.floor, f.occupancyPercent, pct(f.occupancyPercent)]), 100);
    return;
  }
  if (!salesCanvas.isConnected) return;
  const { Chart } = window;
  const text = "#cfc9de";
  const grid = "rgba(255,255,255,0.06)";
  Chart.defaults.font.family = getComputedStyle(document.body).fontFamily;
  Chart.defaults.color = text;

  state.charts.push(
    new Chart(salesCanvas, {
      type: "bar",
      data: {
        labels: data.salesByEvent.map((e) => `${formatDay(e.date)} · ${e.name}`),
        datasets: [
          {
            label: "Ingresos",
            data: data.salesByEvent.map((e) => e.grossAfterRefunds),
            backgroundColor: "rgba(139, 92, 246, 0.65)",
            borderColor: "#a78bfa",
            borderWidth: 1,
            borderRadius: 6,
            yAxisID: "y",
          },
          {
            type: "line",
            label: "Mesas vendidas",
            data: data.salesByEvent.map((e) => e.tablesSold),
            borderColor: "#e8b85c",
            backgroundColor: "#e8b85c",
            tension: 0.35,
            pointRadius: 4,
            yAxisID: "y1",
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: "index", intersect: false },
        plugins: {
          legend: { labels: { color: text } },
          tooltip: { callbacks: { label: (ctx) => (ctx.dataset.yAxisID === "y" ? `Ingresos: ${formatARS(ctx.raw)}` : `Mesas vendidas: ${ctx.raw}`) } },
        },
        scales: {
          x: { ticks: { color: text, maxRotation: 45, autoSkip: true }, grid: { display: false } },
          y: { beginAtZero: true, ticks: { color: text, callback: (v) => formatARS(v) }, grid: { color: grid } },
          y1: { beginAtZero: true, position: "right", ticks: { color: text, precision: 0 }, grid: { drawOnChartArea: false } },
        },
      },
    }),
  );

  const palette = ["#8b5cf6", "#e8b85c", "#22c55e", "#ec4899", "#38bdf8"];
  state.charts.push(
    new Chart(floorsCanvas, {
      type: "bar",
      data: {
        labels: data.occupancyByFloor.map((f) => (f.floorIndex ? `Piso ${f.floorIndex} · ${f.floor}` : f.floor)),
        datasets: [
          {
            label: "Ocupación %",
            data: data.occupancyByFloor.map((f) => f.occupancyPercent),
            backgroundColor: data.occupancyByFloor.map((_, i) => palette[i % palette.length]),
            borderRadius: 8,
          },
        ],
      },
      options: {
        indexAxis: "y",
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { display: false },
          tooltip: {
            callbacks: {
              label: (ctx) => {
                const f = data.occupancyByFloor[ctx.dataIndex];
                return `${pct(f.occupancyPercent)} · ${f.sold}/${f.offered} mesas · ${formatARS(f.revenue)}`;
              },
            },
          },
        },
        scales: {
          x: { min: 0, max: 100, ticks: { color: text, callback: (v) => `${v}%` }, grid: { color: grid } },
          y: { ticks: { color: text }, grid: { display: false } },
        },
      },
    }),
  );
}

function fallbackBars(rows, max = Math.max(1, ...rows.map((r) => r[1]))) {
  return `<div class="stack" style="gap:8px">${rows
    .map(
      ([label, value, text]) => `<div><div class="row-between small"><span>${escapeHtml(label)}</span><strong>${text}</strong></div>
        <div style="height:8px;border-radius:99px;background:var(--surface-3)"><div style="height:100%;width:${Math.min(100, (value / max) * 100)}%;border-radius:99px;background:var(--gradient)"></div></div></div>`,
    )
    .join("")}</div>`;
}

function exportStatsCsv(data, rangeLabel) {
  const k = data.kpis;
  const rows = [
    ["Kluby · Reporte BI", state.club.name, rangeLabel],
    ["Desde", arDateKey(data.period.from), "Hasta", arDateKey(data.period.to)],
    [],
    ["KPI", "Valor"],
    ["Ocupación VIP %", csvNumber(k.occupancyPercent)],
    ["Ticket promedio", csvNumber(k.averageTicket)],
    ["Mesas vendidas", k.tablesSold],
    ["Mesas ofrecidas", k.tablesOffered],
    ["Ingresos brutos", csvNumber(k.gross)],
    ["Reintegros", csvNumber(k.refunds)],
    ["Ingresos totales", csvNumber(k.revenue)],
    ["Comisión Kluby", csvNumber(k.commission)],
    ["Neto boliche", csvNumber(k.net)],
    ["No-show %", csvNumber(k.noShowRate)],
    ["Invitados Mesa Abierta", k.openTableGuests],
    [],
    ["Evento", "Fecha", "Género", "Mesas ofrecidas", "Mesas vendidas", "Ocupación %", "Ingresos brutos", "Reintegros", "Ingresos netos de reintegros", "Comisión", "Neto boliche", "Ticket promedio", "Mesas Abiertas", "Invitados", "No-shows", "Cancelaciones"],
    ...data.salesByEvent.map((e) => [
      e.name,
      arDateKey(e.date),
      e.genre,
      e.tablesOffered,
      e.tablesSold,
      csvNumber(e.occupancyPercent),
      csvNumber(e.gross),
      csvNumber(e.refunds),
      csvNumber(e.grossAfterRefunds),
      csvNumber(e.commission),
      csvNumber(e.net),
      csvNumber(e.averageTicket),
      e.openTables,
      e.guests,
      e.noShows,
      e.cancelled,
    ]),
    [],
    ["Piso", "Mesas ofrecidas", "Mesas vendidas", "Ocupación %", "Facturación de mesas"],
    ...data.occupancyByFloor.map((f) => [f.floor, f.offered, f.sold, csvNumber(f.occupancyPercent), csvNumber(f.revenue)]),
  ];
  downloadCsv(`kluby-reporte-${state.club.name.replace(/\W+/g, "-").toLowerCase()}-${arDateKey()}.csv`, rows);
}

// ═════════════════════════════ Inicio ═════════════════════════════

(async function init() {
  const user = await guardPage(["CLUB_ADMIN", "SUPER_ADMIN"]);
  if (!user) return;
  state.user = user;
  renderUserMenu(user, { extraLinks: '<a class="btn btn-ghost btn-sm btn-block" href="index.html#planes">Ver planes</a>' });
  api.get("/api/plans", { auth: false }).then((p) => (state.plans = p)).catch(() => {});
  try {
    await reloadClubs(remember.get("club"));
  } catch (error) {
    $("#tab-content").innerHTML = emptyState("No pudimos cargar tus boliches", error.message);
    return;
  }
  const hashTab = location.hash.slice(1);
  state.tab = TABS.includes(hashTab) ? hashTab : state.club ? "live" : "clubs";
  if (location.hash !== `#${state.tab}`) history.replaceState(null, "", `#${state.tab}`);
  renderHeader();
  renderTab();
})();
