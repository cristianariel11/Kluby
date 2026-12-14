// App cliente B2C: explorar, wizard de reserva en 4 pasos, Mis Mesas, Mesas Abiertas, notificaciones y perfil.
import { api, assetSrc, getUser, logout, refreshMe, requireSession, roleHome, setSession, uploadImage } from "./kluby-api.js";
import {
  $,
  $$,
  confirmDialog,
  debounce,
  emptyState,
  escapeHtml,
  formatARS,
  formatDateTime,
  formatDay,
  formatLongDay,
  formatNumber,
  initials,
  openImageCropper,
  openModal,
  renderQR,
  skeleton,
  statusBadge,
  timeAgo,
  toast,
  toastError,
  withLoading,
  ZONES,
} from "./kluby-ui.js";
import { bindFlyerLightbox, clubLogo, flyerThumb, mountExplorer } from "./explore-view.js";
import { zonesHtml } from "./floor-zones.js";

const user = requireSession();
let me = user;
let explorerMounted = false;
let plansInfo = null;

// ═════════════════════════════ Router ═════════════════════════════

function parseHash() {
  const raw = location.hash.replace(/^#\/?/, "") || "explorar";
  const [path, query = ""] = raw.split("?");
  const [view, param] = path.split("/");
  return { view, param, query: new URLSearchParams(query) };
}

function navigate(hash) {
  if (location.hash === hash) route();
  else location.hash = hash;
}

const VIEWS = ["explorar", "reservar", "mis-mesas", "mesas-abiertas", "perfil"];

function showView(name) {
  $$("[data-view]").forEach((v) => (v.hidden = v.dataset.view !== name));
  $$("[data-nav]").forEach((a) => a.classList.toggle("is-active", a.dataset.nav === name));
  window.scrollTo({ top: 0, behavior: "instant" in window ? "instant" : "auto" });
}

async function route() {
  const { view, param, query } = parseHash();
  stopMapRefresh();
  if (view === "reserva" && param) {
    showView("mis-mesas");
    await renderMyTables();
    openReservationDetail(param, { openChat: query.get("chat") === "1" });
    return;
  }
  const target = VIEWS.includes(view) ? view : "explorar";
  showView(target);
  if (target === "explorar") renderExplorer();
  if (target === "reservar") enterWizard(query);
  if (target === "mis-mesas") renderMyTables();
  if (target === "mesas-abiertas") renderOpenTables();
  if (target === "perfil") renderProfile(query.get("tab"));
}

window.addEventListener("hashchange", route);

// ═════════════════════════════ Header y sesión ═════════════════════════════

function renderHeader() {
  const avatar = $("#header-avatar");
  avatar.innerHTML = me.profileImageUrl ? `<img src="${escapeHtml(assetSrc(me.profileImageUrl))}" alt="" />` : escapeHtml(initials(me.fullName));
  $("#greeting").textContent = `Hola, ${me.fullName.split(" ")[0]}`;
  $("#role-banner").innerHTML =
    me.role !== "CLIENT"
      ? `<div class="alert alert-info row-between" style="margin-bottom:16px"><span>Estás en la app de clientes con una cuenta de ${escapeHtml(me.role)}.</span><a class="btn btn-sm btn-ghost" href="${roleHome(me.role)}">Ir a mi panel</a></div>`
      : "";
}

// ═════════════════════════════ Notificaciones ═════════════════════════════

async function refreshBell() {
  try {
    const { unread } = await api.get("/api/notifications?unreadOnly=true");
    const counter = $("#bell-count");
    counter.hidden = unread === 0;
    counter.textContent = unread > 9 ? "9+" : String(unread);
  } catch {
    /* el banner offline ya avisa */
  }
}

/** Traduce los linkUrl que genera la API a rutas de la app. */
function mapLink(link) {
  if (!link) return null;
  let m = link.match(/^\/reservas\/([0-9a-f-]{36})(\/chat)?/);
  if (m) return `#/reserva/${m[1]}${m[2] ? "?chat=1" : ""}`;
  if (link.startsWith("/puntos")) return "#/perfil?tab=puntos";
  m = link.match(/^\/eventos\/([0-9a-f-]{36})/);
  if (m) return `#/reservar?event=${m[1]}`;
  if (link.startsWith("/panel")) return "panel.html";
  return null;
}

async function openNotifications() {
  const modal = openModal({ title: "Notificaciones", content: skeleton(2) });
  try {
    const { notifications, unread } = await api.get("/api/notifications");
    modal.body.innerHTML = notifications.length
      ? `${unread ? '<div class="row-between" style="margin-bottom:10px"><span class="muted small">' + unread + ' sin leer</span><button class="btn btn-ghost btn-sm" data-read-all>Marcar todas como leídas</button></div>' : ""}
         <div class="list">${notifications
           .map(
             (n) => `<div class="list-item notif ${n.isRead ? "" : "is-unread"}" data-id="${n.id}" data-link="${escapeHtml(n.linkUrl ?? "")}">
                <div class="grow"><strong>${escapeHtml(n.title)}</strong><div class="small">${escapeHtml(n.message)}</div><div class="tiny muted">${timeAgo(n.createdAt)}</div></div>
              </div>`,
           )
           .join("")}</div>`
      : emptyState("No tenés notificaciones", "Te avisamos acá cuando pase algo con tus mesas.");
    modal.body.addEventListener("click", async (e) => {
      if (e.target.closest("[data-read-all]")) {
        await api.patch("/api/notifications/read-all");
        $$(".notif", modal.body).forEach((n) => n.classList.remove("is-unread"));
        e.target.closest("[data-read-all]").remove();
        refreshBell();
        return;
      }
      const item = e.target.closest(".notif");
      if (!item) return;
      if (item.classList.contains("is-unread")) {
        api.patch(`/api/notifications/${item.dataset.id}/read`).then(refreshBell).catch(() => {});
        item.classList.remove("is-unread");
      }
      const target = mapLink(item.dataset.link);
      if (target) {
        modal.close();
        if (target.startsWith("#")) navigate(target);
        else location.href = target;
      }
    });
  } catch (error) {
    modal.body.innerHTML = emptyState("No pudimos cargar las notificaciones", error.message);
  }
}

$("#bell").addEventListener("click", openNotifications);

// ═════════════════════════════ Ticket QR ═════════════════════════════

function openTicket({ code, kind = "Reserva", eventName, clubName, tableLabel, date, startTime, note }) {
  const modal = openModal({
    title: kind === "Invitado" ? "Tu ticket de invitado" : "Tu ticket QR",
    size: "sm",
    content: `
      <div class="ticket">
        <span class="badge badge-gold">${escapeHtml(kind)}</span>
        <div><div class="ticket-qr" id="ticket-qr"></div></div>
        <div class="ticket-code">${escapeHtml(code)}</div>
        <p class="muted small">Mostralo en la puerta. Si no se puede escanear, dictá el código.</p>
        <div class="ticket-divider"></div>
        <dl class="kv">
          <dt>Boliche</dt><dd>${escapeHtml(clubName)}</dd>
          <dt>Evento</dt><dd>${escapeHtml(eventName)}</dd>
          <dt>Mesa</dt><dd>${escapeHtml(tableLabel)}</dd>
          <dt>Fecha</dt><dd>${escapeHtml(formatDay(date))}${startTime ? " · " + escapeHtml(startTime) : ""}</dd>
        </dl>
        ${note ? `<p class="small" style="margin-top:12px">${note}</p>` : ""}
      </div>`,
  });
  renderQR($("#ticket-qr", modal.body), code, 260);
  return modal;
}

function ticketFromReservation(r, asGuest = false) {
  return openTicket({
    code: asGuest ? r.myGuest.ticketCode : r.code,
    kind: asGuest ? "Invitado" : r.mode === "OPEN_TABLE" ? "Anfitrión · Mesa Abierta" : "Reserva",
    eventName: r.event.name,
    clubName: r.club.name,
    tableLabel: `${r.table.label}${r.table.floor ? " · " + r.table.floor.name : ""}`,
    date: r.event.date,
    startTime: r.event.startTime,
  });
}

// ═════════════════════════════ Explorar ═════════════════════════════

function renderExplorer() {
  if (explorerMounted) return;
  explorerMounted = true;
  mountExplorer($("#explorer"), {
    onReserveEvent: (eventId, clubId) => navigate(`#/reservar?club=${clubId}&event=${eventId}`),
    onReserveClub: (clubId) => navigate(`#/reservar?club=${clubId}`),
  });
}

// ═════════════════════════════ Wizard de reserva ═════════════════════════════

const wizard = {
  step: 1,
  club: null,
  event: null,
  products: null,
  tablesData: null,
  floorId: null,
  table: null,
  reservation: null,
  loyalty: null,
  paymentType: "DEPOSIT",
  usePoints: false,
  points: 0,
  accepted: false,
  countdown: null,
};

let mapTimer = null;
function stopMapRefresh() {
  clearInterval(mapTimer);
  mapTimer = null;
  clearInterval(wizard.countdown);
}

function resetWizard() {
  Object.assign(wizard, { step: 1, club: null, event: null, products: null, tablesData: null, floorId: null, table: null, reservation: null, loyalty: null, paymentType: "DEPOSIT", usePoints: false, points: 0, accepted: false });
}

function renderStepper() {
  $$("#stepper .step").forEach((s) => {
    const n = Number(s.dataset.step);
    s.classList.toggle("is-current", n === wizard.step);
    s.classList.toggle("is-done", n < wizard.step);
  });
}

$("#stepper").addEventListener("click", (e) => {
  const step = e.target.closest(".step.is-done");
  if (!step || wizard.reservation) return; // con un hold activo no se vuelve atrás desde el stepper
  goStep(Number(step.dataset.step));
});

/** Reemplaza el contenedor por uno vacío: descarta los listeners del render anterior. */
function freshContainer(selector) {
  const old = $(selector);
  const fresh = old.cloneNode(false);
  old.replaceWith(fresh);
  return fresh;
}

function goStep(n) {
  stopMapRefresh();
  wizard.step = n;
  renderStepper();
  const body = freshContainer("#wizard");
  if (n === 1) return stepClub(body);
  if (n === 2) return stepEvent(body);
  if (n === 3) return stepMap(body);
  return stepCheckout(body);
}

/** Entrada al wizard: admite ?club=, ?event= y ?resume=<reservationId>. */
async function enterWizard(query) {
  const clubId = query.get("club");
  const eventId = query.get("event");
  const resumeId = query.get("resume");
  try {
    if (resumeId) {
      const { reservation } = await api.get(`/api/reservations/${resumeId}`);
      if (reservation.status !== "PENDING_PAYMENT") {
        toast("Esa reserva ya no está pendiente de pago", "warning");
        return navigate("#/mis-mesas");
      }
      resetWizard();
      wizard.reservation = reservation;
      wizard.club = reservation.club;
      wizard.event = { ...reservation.event, club: reservation.club };
      wizard.table = { ...reservation.table, depositAmount: reservation.depositAmount };
      wizard.usePoints = reservation.loyaltyPointsRedeemed > 0;
      wizard.points = reservation.loyaltyPointsRedeemed;
      return goStep(4);
    }
    if (eventId) {
      if (!(wizard.event?.id === eventId && wizard.step >= 2)) {
        const { event } = await api.get(`/api/events/${eventId}`);
        resetWizard();
        wizard.club = event.club;
        wizard.event = event;
        return goStep(3);
      }
      return goStep(wizard.step);
    }
    if (clubId) {
      if (wizard.club?.id !== clubId) {
        const { club } = await api.get(`/api/clubs/${clubId}`);
        resetWizard();
        wizard.club = club;
      }
      return goStep(Math.max(2, Math.min(wizard.step, 3)));
    }
    return goStep(wizard.reservation ? 4 : wizard.step || 1);
  } catch (error) {
    toastError(error);
    resetWizard();
    goStep(1);
  }
}

// ── Paso 1: boliche ──
async function stepClub(body) {
  body.innerHTML = `
    <div class="filters" style="grid-template-columns:1fr">
      <div class="chips" data-zone-chips>
        <button class="chip is-active" data-zone="">Todas</button>
        ${Object.entries(ZONES).map(([k, v]) => `<button class="chip" data-zone="${k}">${v}</button>`).join("")}
      </div>
      <input class="input" type="search" placeholder="Buscar boliche…" data-search />
    </div>
    <div data-list>${skeleton(3)}</div>`;
  const list = $("[data-list]", body);
  let zone = "";
  let q = "";
  const load = async () => {
    try {
      const qs = new URLSearchParams();
      if (zone) qs.set("zone", zone);
      if (q) qs.set("q", q);
      const { clubs } = await api.get(`/api/clubs?${qs}`);
      list.innerHTML = clubs.length
        ? `<div class="grid grid-2">${clubs
            .map(
              (c) => `
          <article class="card select-card ${wizard.club?.id === c.id ? "is-selected" : ""}" data-club="${c.id}">
            <div class="row">${clubLogo(c)}<div><h3>${escapeHtml(c.name)}</h3><span class="muted small">${escapeHtml(ZONES[c.zone])} · ${escapeHtml(c.address)}</span></div></div>
            <div class="row-between" style="margin-top:10px">
              <span class="badge ${c.upcomingEvents ? "badge-violet" : "badge-muted"}">${c.upcomingEvents} noches próximas</span>
              <span class="muted small">1 pt = ${formatARS(c.pointValue)}</span>
            </div>
          </article>`,
            )
            .join("")}</div>`
        : emptyState("No encontramos boliches", "Probá con otra zona o búsqueda.");
    } catch (error) {
      list.innerHTML = emptyState("No pudimos cargar los boliches", error.message);
    }
  };
  body.addEventListener("click", async (e) => {
    const chip = e.target.closest("[data-zone]");
    if (chip) {
      zone = chip.dataset.zone;
      $$("[data-zone]", body).forEach((c) => c.classList.toggle("is-active", c === chip));
      return load();
    }
    const card = e.target.closest("[data-club]");
    if (card) {
      const { club } = await api.get(`/api/clubs/${card.dataset.club}`);
      if (wizard.club?.id !== club.id) {
        wizard.event = null;
        wizard.table = null;
      }
      wizard.club = club;
      goStep(2);
    }
  });
  $("[data-search]", body).addEventListener(
    "input",
    debounce((e) => {
      q = e.target.value.trim();
      load();
    }, 300),
  );
  load();
}

// ── Paso 2: noche + carta ──
async function stepEvent(body) {
  body.innerHTML = `
    <div class="card row" style="margin-bottom:14px">${clubLogo(wizard.club)}<div class="grow"><h3>${escapeHtml(wizard.club.name)}</h3><span class="muted small">${escapeHtml(wizard.club.address)}</span></div><button class="btn btn-ghost btn-sm" data-change-club>Cambiar</button></div>
    <p class="section-title">Elegí la noche</p>
    <div data-events>${skeleton(2)}</div>
    <div data-menu></div>
    <div class="wizard-footer">
      <button class="btn btn-ghost" data-back>← Boliche</button>
      <button class="btn btn-primary" data-next ${wizard.event ? "" : "disabled"}>Ver mapa de mesas →</button>
    </div>`;
  const list = $("[data-events]", body);
  bindFlyerLightbox(body);

  const renderMenu = async () => {
    const menu = $("[data-menu]", body);
    if (!wizard.event) return (menu.innerHTML = "");
    menu.innerHTML = `<div class="section"><p class="section-title">Carta de botellas (referencial)</p>${skeleton(1)}</div>`;
    try {
      const { categories } = await api.get(`/api/events/${wizard.event.id}/products`);
      wizard.products = categories;
      menu.innerHTML = `<div class="section card">
        <p class="section-title">Carta de botellas · ${escapeHtml(wizard.event.name)}</p>
        ${
          categories.length
            ? categories
                .map(
                  (c) => `<h4 style="margin-top:12px">${escapeHtml(c.category)}</h4>
                    <dl class="kv">${c.products
                      .map((p) => `<dt>${escapeHtml(p.name)}${p.description ? `<div class="tiny">${escapeHtml(p.description)}</div>` : ""}</dt><dd class="price">${formatARS(p.price)}</dd>`)
                      .join("")}</dl>`,
                )
                .join("")
            : '<p class="muted">El boliche todavía no cargó la carta.</p>'
        }
        <p class="tiny muted" style="margin-top:10px">Precios de referencia. El consumo incluido depende de la mesa.</p>
      </div>`;
    } catch {
      menu.innerHTML = "";
    }
  };

  try {
    const { events } = await api.get(`/api/events?clubId=${wizard.club.id}`);
    list.innerHTML = events.length
      ? `<div class="grid grid-2">${events
          .map(
            (e) => `
        <article class="card event-card select-card ${wizard.event?.id === e.id ? "is-selected" : ""}" data-event="${e.id}">
          ${flyerThumb(e)}
          <div>
            <span class="badge badge-violet">${escapeHtml(e.genre)}</span>
            <h3 style="margin-top:8px">${escapeHtml(e.name)}</h3>
            <div class="meta"><span>📅 ${escapeHtml(formatDay(e.date))}</span><span>🕐 ${escapeHtml(e.startTime)}–${escapeHtml(e.endTime)}</span></div>
            <div class="row-between">
              <span class="badge ${e.availableTables ? "badge-success" : "badge-danger"}">${e.availableTables}/${e.tablesCount} mesas libres</span>
              ${e.minPrice ? `<span class="small">desde <span class="price">${formatARS(e.minPrice)}</span></span>` : ""}
            </div>
            ${e.flyerImageUrl ? `<button class="btn btn-ghost btn-sm" style="margin-top:8px" data-flyer="${escapeHtml(assetSrc(e.flyerImageUrl))}" data-flyer-alt="${escapeHtml(e.name)}">Ver flyer</button>` : ""}
          </div>
        </article>`,
          )
          .join("")}</div>`
      : emptyState("Este boliche no tiene noches publicadas", "Elegí otro boliche.");
    if (wizard.event) renderMenu();
  } catch (error) {
    list.innerHTML = emptyState("No pudimos cargar las noches", error.message);
  }

  body.addEventListener("click", async (e) => {
    if (e.target.closest("[data-flyer]")) return;
    if (e.target.closest("[data-change-club]") || e.target.closest("[data-back]")) return goStep(1);
    if (e.target.closest("[data-next]")) return goStep(3);
    const card = e.target.closest("[data-event]");
    if (card) {
      const { event } = await api.get(`/api/events/${card.dataset.event}`);
      if (wizard.event?.id !== event.id) wizard.table = null;
      wizard.event = event;
      $$("[data-event]", body).forEach((c) => c.classList.toggle("is-selected", c === card));
      $("[data-next]", body).disabled = false;
      renderMenu();
    }
  });
}

// ── Paso 3: mapa 2D multi-piso ──
async function stepMap(body) {
  body.innerHTML = `
    <div class="card row-between" style="margin-bottom:14px">
      <div><h3>${escapeHtml(wizard.event.name)}</h3><span class="muted small">${escapeHtml(wizard.club.name)} · ${escapeHtml(formatLongDay(wizard.event.date))} · ${escapeHtml(wizard.event.startTime)}</span></div>
      <button class="btn btn-ghost btn-sm" data-change-event>Cambiar noche</button>
    </div>
    <div class="layout-split">
      <div>
        <div class="segmented floor-tabs" data-floors></div>
        <div class="map-canvas" data-map></div>
        <div class="map-legend">
          <span><i class="legend-dot available"></i>Libre</span>
          <span><i class="legend-dot taken"></i>Ocupada / en pago</span>
          <span><i class="legend-dot selected"></i>Seleccionada</span>
          <span><i class="legend-dot mine"></i>Tu mesa</span>
          <span class="muted tiny" data-updated></span>
        </div>
      </div>
      <div class="table-detail" data-detail></div>
    </div>
    <div class="wizard-footer">
      <button class="btn btn-ghost" data-back>← Noche</button>
      <button class="btn btn-gold" data-next disabled>Reservar esta mesa →</button>
    </div>`;

  const load = async () => {
    try {
      wizard.tablesData = await api.get(`/api/events/${wizard.event.id}/tables`);
      if (wizard.tablesData.unassignedTables?.length) {
        wizard.tablesData.floors.push({ id: "sin-piso", floorIndex: 0, name: "General", backgroundImage: null, tables: wizard.tablesData.unassignedTables });
      }
      const floors = wizard.tablesData.floors.filter((f) => f.tables.length);
      if (!floors.length) {
        $("[data-map]", body).outerHTML = emptyState("El boliche todavía no cargó el mapa de mesas", "Elegí otra noche.");
        return;
      }
      if (!floors.some((f) => f.id === wizard.floorId)) wizard.floorId = floors[0].id;
      // Si la mesa elegida fue tomada mientras mirabas, se deselecciona.
      if (wizard.table) {
        const fresh = floors.flatMap((f) => f.tables).find((t) => t.id === wizard.table.id);
        if (!fresh || fresh.status !== "AVAILABLE") {
          if (fresh && !fresh.isMine) toast(`La mesa ${wizard.table.label} acaba de ser tomada`, "warning");
          wizard.table = fresh?.isMine ? fresh : null;
        } else wizard.table = fresh;
      }
      renderFloors(floors);
      renderMap();
      renderDetail();
      $("[data-updated]", body).textContent = `Actualizado ${new Date().toLocaleTimeString("es-AR", { hour: "2-digit", minute: "2-digit", second: "2-digit" })}`;
    } catch (error) {
      toastError(error);
    }
  };

  const renderFloors = (floors) => {
    $("[data-floors]", body).innerHTML = floors
      .map((f) => `<button data-floor="${f.id}" class="${f.id === wizard.floorId ? "is-active" : ""}">Piso ${f.floorIndex} · ${escapeHtml(f.name)}</button>`)
      .join("");
  };

  const renderMap = () => {
    const floor = wizard.tablesData.floors.find((f) => f.id === wizard.floorId);
    const map = $("[data-map]", body);
    if (!map || !floor) return;
    map.classList.toggle("has-bg", Boolean(floor.backgroundImage));
    map.style.backgroundImage = floor.backgroundImage ? `url("${assetSrc(floor.backgroundImage)}")` : "";
    $$(".map-table, .map-zone", map).forEach((t) => t.remove());
    map.insertAdjacentHTML("beforeend", zonesHtml(floor.zones ?? []));
    map.insertAdjacentHTML(
      "beforeend",
      floor.tables
        .map((t) => {
          const selected = wizard.table?.id === t.id;
          const cls = selected ? "is-selected" : t.status === "AVAILABLE" ? "is-available" : t.isMine ? "is-mine" : "is-taken";
          return `<button class="map-table ${cls}" style="left:${t.posX}%;top:${t.posY}%" data-table="${t.id}" ${t.status !== "AVAILABLE" && !t.isMine ? 'aria-disabled="true"' : ""} aria-label="Mesa ${escapeHtml(t.label)}, ${t.status === "AVAILABLE" ? "libre" : t.isMine ? "tu mesa" : "ocupada"}">${escapeHtml(t.label)}<small>${t.capacity}p</small></button>`;
        })
        .join(""),
    );
  };

  const renderDetail = () => {
    const detail = $("[data-detail]", body);
    const next = $("[data-next]", body);
    const t = wizard.table;
    if (!t) {
      detail.innerHTML = `<div class="card"><h3>Elegí una mesa</h3><p class="muted">Tocá una mesa verde del mapa para ver su precio y condiciones. Las rojas están reservadas o alguien las está pagando.</p></div>`;
      next.disabled = true;
      return;
    }
    detail.innerHTML = `
      <div class="card card-glow">
        <div class="row-between"><h3>Mesa ${escapeHtml(t.label)}</h3>${t.isMine ? '<span class="badge badge-gold">Retenida para vos</span>' : '<span class="badge badge-success">Libre</span>'}</div>
        <dl class="kv" style="margin-top:10px">
          <dt>Capacidad</dt><dd>${t.capacity} personas</dd>
          <dt>Precio total</dt><dd class="price">${formatARS(t.price)}</dd>
          <dt>Seña</dt><dd>${t.depositPercent}% · ${formatARS(t.depositAmount)}</dd>
          <dt>Consumición incluida</dt><dd>${t.consumptionPercent}% del valor</dd>
        </dl>
        <p class="tiny muted" style="margin-top:10px">Al continuar retenemos la mesa por ${plansInfo?.reservationHoldMinutes ?? 10} minutos mientras pagás.</p>
      </div>`;
    next.disabled = false;
  };

  body.addEventListener("click", (e) => {
    if (e.target.closest("[data-change-event]") || e.target.closest("[data-back]")) return goStep(2);
    const floorBtn = e.target.closest("[data-floor]");
    if (floorBtn) {
      wizard.floorId = floorBtn.dataset.floor;
      renderFloors(wizard.tablesData.floors.filter((f) => f.tables.length));
      return renderMap();
    }
    const tableBtn = e.target.closest("[data-table]");
    if (tableBtn) {
      const t = wizard.tablesData.floors.flatMap((f) => f.tables).find((x) => x.id === tableBtn.dataset.table);
      if (!t || (t.status !== "AVAILABLE" && !t.isMine)) return toast("Esa mesa no está disponible", "warning");
      wizard.table = t;
      renderMap();
      renderDetail();
      return;
    }
    if (e.target.closest("[data-next]") && wizard.table) goStep(4);
  });

  await load();
  mapTimer = setInterval(load, 15000);
}

// ── Paso 4: hold, Mesa Abierta, puntos, pago ──
async function stepCheckout(body) {
  body.innerHTML = `<div class="card skeleton"></div>`;

  // 1. Hold TTL (o reutiliza el existente si se reanuda).
  if (!wizard.reservation || wizard.reservation.table.id !== wizard.table.id) {
    try {
      const { reservation } = await api.post("/api/reservations/hold", { tableId: wizard.table.id });
      wizard.reservation = reservation;
      wizard.usePoints = false;
      wizard.points = 0;
    } catch (error) {
      if (error.status === 409) toast("¡Uy! Otra persona tomó esa mesa hace instantes. Elegí otra.", "error", 5000);
      else toastError(error);
      wizard.table = null;
      return goStep(3);
    }
  }

  // 2. Saldo de puntos en este boliche (sumando los que ya estén aplicados al hold).
  try {
    wizard.loyalty = await api.get(`/api/loyalty/balances?clubId=${wizard.club.id}`);
  } catch {
    wizard.loyalty = null;
  }

  const r = () => wizard.reservation;
  const available = () => (wizard.loyalty?.points ?? 0) + (r().loyaltyPointsRedeemed ?? 0);
  const pointValue = () => Number(wizard.loyalty?.pointValue ?? wizard.club.pointValue ?? 1);
  const rules = () => wizard.loyalty?.rules ?? { minRedeemPoints: 100, maxRedeemPercent: 30 };
  const maxPoints = () => Math.min(available(), Math.floor((Number(r().table.price) * rules().maxRedeemPercent) / 100 / pointValue()));
  const canRedeem = () => maxPoints() >= rules().minRedeemPoints;
  const tiers = (wizard.club.refundPolicy?.tiers ?? []).slice().sort((a, b) => b.minHoursBefore - a.minHoursBefore);

  body.innerHTML = `
    <div class="alert alert-warning row-between" style="margin-bottom:14px">
      <span>Mesa <strong>${escapeHtml(r().table.label)}</strong> retenida para vos</span>
      <span class="countdown" data-countdown>--:--</span>
    </div>
    <div class="layout-split">
      <div class="stack">
        <section class="card">
          <label class="switch">
            <span><strong>Abrir mesa a invitados</strong><br /><span class="muted small">Mesa Abierta / Split Bill: otros clientes se postulan y pagan su parte.</span></span>
            <input type="checkbox" data-open ${r().mode === "OPEN_TABLE" ? "checked" : ""} ${r().table.capacity < 2 ? "disabled" : ""} />
          </label>
          <div data-open-config ${r().mode === "OPEN_TABLE" ? "" : "hidden"} style="margin-top:12px">
            <label class="field"><span>Cupo máximo de invitados</span>
              <select data-max-guests>${Array.from({ length: Math.max(1, r().table.capacity - 1) }, (_, i) => i + 1)
                .map((n) => `<option value="${n}" ${n === (r().maxGuests || Math.min(4, r().table.capacity - 1)) ? "selected" : ""}>${n} ${n === 1 ? "invitado" : "invitados"}</option>`)
                .join("")}</select>
            </label>
            <p class="small muted" data-share></p>
          </div>
        </section>

        <section class="card">
          <div class="row-between">
            <strong>⭐ Kluby Points en ${escapeHtml(wizard.club.name)}</strong>
            <span class="points-pill">${formatNumber(available())} pts</span>
          </div>
          <p class="small muted" style="margin:6px 0 10px">1 punto = ${formatARS(pointValue())}. Mínimo ${rules().minRedeemPoints} pts, hasta el ${rules().maxRedeemPercent}% de la mesa.</p>
          <label class="switch">
            <span>Usar puntos</span>
            <input type="checkbox" data-use-points ${canRedeem() ? "" : "disabled"} ${wizard.usePoints ? "checked" : ""} />
          </label>
          ${canRedeem() ? "" : `<p class="tiny muted" style="margin-top:6px">Necesitás al menos ${rules().minRedeemPoints} puntos en este boliche para canjear.</p>`}
          <div data-points-config ${wizard.usePoints ? "" : "hidden"} style="margin-top:12px">
            <input type="range" data-points min="${rules().minRedeemPoints}" max="${Math.max(rules().minRedeemPoints, maxPoints())}" step="10" value="${wizard.points || maxPoints()}" />
            <div class="row-between small"><span data-points-label></span><span class="gold" data-discount-label></span></div>
          </div>
        </section>

        <section class="card">
          <span class="field-label">Modalidad de pago</span>
          <div class="segmented" style="margin-top:8px" data-pay-type>
            <button data-type="DEPOSIT" class="${wizard.paymentType === "DEPOSIT" ? "is-active" : ""}">Seña (${r().table.depositPercent}%)</button>
            <button data-type="FULL" class="${wizard.paymentType === "FULL" ? "is-active" : ""}">Total</button>
          </div>
          <p class="tiny muted" style="margin-top:8px" data-pay-hint></p>
        </section>
      </div>

      <aside class="stack">
        <section class="card card-glow">
          <h3>Resumen</h3>
          <p class="muted small">${escapeHtml(wizard.event.name)} · ${escapeHtml(formatDay(wizard.event.date))} · Mesa ${escapeHtml(r().table.label)}</p>
          <dl class="kv" data-summary></dl>
        </section>
        <section class="card">
          <label class="check"><input type="checkbox" data-accept ${wizard.accepted ? "checked" : ""} />
            <span>Acepto la <a href="cancelacion.html?club=${wizard.club.id}" target="_blank" rel="noopener">política de cancelación</a> de ${escapeHtml(wizard.club.name)}:
              ${tiers.map((t) => `${t.refundPercent}% con ${t.minHoursBefore} h`).join(", ")}${tiers.length ? "; después, sin reintegro." : ""}</span>
          </label>
          <div class="stack" style="margin-top:14px">
            <button class="btn btn-gold btn-block btn-lg" data-pay="DEMO">Confirmar pago directo</button>
            <button class="btn btn-mp btn-block btn-lg" data-pay="MERCADOPAGO">Pagar con Mercado Pago</button>
            <button class="btn btn-ghost btn-block btn-sm" data-release>Liberar mesa y elegir otra</button>
          </div>
        </section>
      </aside>
    </div>`;

  const renderSummary = () => {
    const res = r();
    const discount = Number(res.loyaltyDiscount ?? 0);
    const open = res.mode === "OPEN_TABLE";
    // El servidor calcula lo que puede pagar el anfitrión (en Mesa Abierta, nunca más que su parte).
    const payable = res.hostPayable ?? { DEPOSIT: res.depositAmount, FULL: res.totalAmount };
    const payNow = wizard.paymentType === "FULL" ? payable.FULL : payable.DEPOSIT;
    const typeButtons = $$("[data-type]", body);
    if (typeButtons.length) {
      typeButtons[0].textContent = `Seña · ${formatARS(payable.DEPOSIT)}`;
      typeButtons[1].textContent = open ? `Mi parte · ${formatARS(payable.FULL)}` : `Total · ${formatARS(payable.FULL)}`;
    }
    const payHint = $("[data-pay-hint]", body);
    if (payHint) {
      payHint.textContent = open
        ? `En Mesa Abierta pagás solo tu parte (o la seña). Cada invitado paga ${formatARS(res.shareAmount)}; los lugares que no se ocupen se abonan en el boliche.`
        : "Con seña pagás el resto en el boliche. El pago total te deja la noche resuelta.";
    }
    $("[data-summary]", body).innerHTML = `
      <dt>Precio de la mesa</dt><dd>${formatARS(res.table.price)}</dd>
      ${discount ? `<dt>Descuento Kluby Points (${formatNumber(res.loyaltyPointsRedeemed)} pts)</dt><dd class="gold">− ${formatARS(discount)}</dd>` : ""}
      <dt>Total de la mesa</dt><dd>${formatARS(res.totalAmount)}</dd>
      <dt>Seña${open ? "" : ` (${res.table.depositPercent}%)`}</dt><dd>${formatARS(payable.DEPOSIT)}</dd>
      ${open ? `<dt>Parte por persona (${res.maxGuests + 1})</dt><dd>${formatARS(res.shareAmount)}</dd>` : ""}
      <dt class="total">A pagar ahora</dt><dd class="total">${formatARS(payNow)}</dd>`;
    const share = $("[data-share]", body);
    if (share) share.textContent = res.mode === "OPEN_TABLE" ? `Cada invitado paga ${formatARS(res.shareAmount)} (total dividido entre ${res.maxGuests + 1}).` : "";
    const btns = $$("[data-pay]", body);
    btns.forEach((b) => (b.disabled = !wizard.accepted));
  };

  const renderPointsLabels = (points) => {
    $("[data-points-label]", body).textContent = `${formatNumber(points)} puntos`;
    $("[data-discount-label]", body).textContent = `− ${formatARS(points * pointValue())}`;
  };

  // Cambios del hold contra la API (recalcula montos con la lógica del servidor).
  const patchHold = async (data) => {
    try {
      const { reservation } = await api.patch(`/api/reservations/${r().id}/hold`, data);
      wizard.reservation = reservation;
      renderSummary();
    } catch (error) {
      toastError(error);
      if (error.status === 410) {
        wizard.reservation = null;
        goStep(3);
      }
    }
  };
  const patchPoints = debounce((points) => patchHold({ loyaltyPointsToRedeem: points }), 400);

  // Contador del hold.
  const tick = () => {
    const ms = new Date(r().expiresAt).getTime() - Date.now();
    const el = $("[data-countdown]", body);
    if (!el) return clearInterval(wizard.countdown);
    if (ms <= 0) {
      clearInterval(wizard.countdown);
      toast("Se venció el tiempo para pagar y la mesa se liberó", "warning", 5000);
      wizard.reservation = null;
      wizard.table = null;
      return goStep(3);
    }
    const m = Math.floor(ms / 60000);
    const s = Math.floor((ms % 60000) / 1000);
    el.textContent = `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  };
  tick();
  wizard.countdown = setInterval(tick, 1000);

  $("[data-open]", body).addEventListener("change", (e) => {
    const on = e.target.checked;
    $("[data-open-config]", body).hidden = !on;
    patchHold(on ? { mode: "OPEN_TABLE", maxGuests: Number($("[data-max-guests]", body).value) } : { mode: "STANDARD" });
  });
  $("[data-max-guests]", body).addEventListener("change", (e) => patchHold({ mode: "OPEN_TABLE", maxGuests: Number(e.target.value) }));

  $("[data-use-points]", body).addEventListener("change", (e) => {
    wizard.usePoints = e.target.checked;
    $("[data-points-config]", body).hidden = !wizard.usePoints;
    const points = wizard.usePoints ? Number($("[data-points]", body).value) : 0;
    wizard.points = points;
    if (wizard.usePoints) renderPointsLabels(points);
    patchHold({ loyaltyPointsToRedeem: points });
  });
  $("[data-points]", body).addEventListener("input", (e) => {
    const points = Number(e.target.value);
    wizard.points = points;
    renderPointsLabels(points);
    patchPoints(points);
  });
  if (wizard.usePoints) renderPointsLabels(Number($("[data-points]", body).value));

  $("[data-pay-type]", body).addEventListener("click", (e) => {
    const b = e.target.closest("[data-type]");
    if (!b) return;
    wizard.paymentType = b.dataset.type;
    $$("[data-type]", body).forEach((x) => x.classList.toggle("is-active", x === b));
    renderSummary();
  });

  $("[data-accept]", body).addEventListener("change", (e) => {
    wizard.accepted = e.target.checked;
    renderSummary();
  });

  $("[data-release]", body).addEventListener("click", async (e) => {
    await withLoading(e.currentTarget, async () => {
      try {
        await api.post(`/api/reservations/${r().id}/cancel`);
        toast("Liberamos la mesa", "info");
      } catch (error) {
        toastError(error);
      }
      wizard.reservation = null;
      wizard.table = null;
      goStep(3);
    });
  });

  $$("[data-pay]", body).forEach((btn) =>
    btn.addEventListener("click", async () => {
      if (!wizard.accepted) return toast("Aceptá la política de cancelación para continuar", "warning");
      await withLoading(btn, async () => {
        try {
          const res = await api.post(`/api/reservations/${r().id}/confirm`, { provider: btn.dataset.pay, paymentType: wizard.paymentType });
          if (res.status === "PENDING" && res.checkoutUrl) {
            toast("Te llevamos a Mercado Pago…", "info");
            clearInterval(wizard.countdown);
            location.href = res.checkoutUrl;
            return;
          }
          clearInterval(wizard.countdown);
          const confirmed = res.reservation;
          toast("¡Reserva confirmada!", "success");
          resetWizard();
          ticketFromReservation(confirmed);
          navigate("#/mis-mesas");
          refreshBell();
        } catch (error) {
          if (error.status === 503) toast("Mercado Pago no está disponible en este entorno. Usá «Confirmar pago directo».", "warning", 6000);
          else if (error.status === 410) {
            toastError(error);
            wizard.reservation = null;
            wizard.table = null;
            goStep(3);
          } else toastError(error);
        }
      });
    }),
  );

  renderSummary();
}

// ═════════════════════════════ Mis Mesas ═════════════════════════════

let myTablesCache = [];

function reservationCard(r) {
  const isGuest = !r.isHost;
  const g = r.myGuest;
  const now = Date.now();
  const started = new Date(r.startsAt).getTime() <= now;
  const active = ["CONFIRMED", "CHECKED_IN"].includes(r.status);
  const canChat = active && (r.isHost || ["CONFIRMED", "ACCEPTED_PENDING_PAYMENT"].includes(g?.status));
  const pendingGuests = r.isHost ? r.guests.filter((x) => x.status === "REQUESTED") : [];
  const joinedGuests = r.guests.filter((x) => x.status === "CONFIRMED" || x.status === "ACCEPTED_PENDING_PAYMENT");
  const holdAlive = r.status === "PENDING_PAYMENT" && r.expiresAt && new Date(r.expiresAt).getTime() > now;

  return `
  <article class="card" data-reservation="${r.id}">
    <div class="event-card">
      ${flyerThumb({ ...r.event, club: r.club })}
      <div>
        <div class="row">
          ${isGuest ? statusBadge(g?.status ?? r.status) : statusBadge(r.status)}
          ${r.mode === "OPEN_TABLE" ? '<span class="badge badge-violet">Mesa Abierta</span>' : ""}
          <span class="badge badge-muted">${isGuest ? "Invitado" : "Anfitrión"}</span>
        </div>
        <h3 style="margin-top:8px">${escapeHtml(r.event.name)}</h3>
        <div class="meta">
          <span>📍 ${escapeHtml(r.club.name)}</span>
          <span>📅 ${escapeHtml(formatDay(r.event.date))} · ${escapeHtml(r.event.startTime)}</span>
          <span>🪑 Mesa ${escapeHtml(r.table.label)}${r.table.floor ? " · " + escapeHtml(r.table.floor.name) : ""}</span>
        </div>
        <div class="small">
          ${isGuest ? `Tu parte: <span class="price">${formatARS(g?.shareAmount)}</span>` : `Total ${formatARS(r.totalAmount)} · Pagado <span class="price">${formatARS(r.amountPaid)}</span>${Number(r.amountRefunded) ? ` · Reintegrado ${formatARS(r.amountRefunded)}` : ""}`}
        </div>
      </div>
    </div>

    ${
      r.isHost && r.mode === "OPEN_TABLE" && active
        ? `<div class="section" style="margin:14px 0 0">
            <p class="section-title">Invitados (${joinedGuests.length}/${r.maxGuests}) · cada uno paga ${formatARS(r.shareAmount)}</p>
            ${
              pendingGuests.length
                ? `<div class="list">${pendingGuests
                    .map(
                      (x) => `<div class="list-item">
                        ${avatarHtml(x.user)}
                        <div class="grow"><strong>${escapeHtml(x.user.fullName)}</strong><div class="tiny muted">Quiere sumarse</div></div>
                        <button class="btn btn-success btn-sm" data-respond="${x.id}" data-decision="ACCEPT" ${r.spotsLeft ? "" : "disabled"}>Aceptar</button>
                        <button class="btn btn-danger btn-sm" data-respond="${x.id}" data-decision="REJECT">Rechazar</button>
                      </div>`,
                    )
                    .join("")}</div>`
                : '<p class="muted small">No hay postulaciones pendientes.</p>'
            }
            ${
              joinedGuests.length
                ? `<div class="row" style="margin-top:10px">${joinedGuests
                    .map((x) => `<span class="badge ${x.status === "CONFIRMED" ? "badge-success" : "badge-warning"}">${escapeHtml(x.user.fullName.split(" ")[0])} · ${x.status === "CONFIRMED" ? "pagó" : "falta pagar"}</span>`)
                    .join("")}</div>`
                : ""
            }
          </div>`
        : ""
    }

    <div class="row" style="margin-top:14px">
      ${r.isHost && active ? `<button class="btn btn-gold btn-sm" data-ticket="${r.id}">Ver Ticket QR</button>` : ""}
      ${isGuest && g?.status === "CONFIRMED" && g.ticketCode ? `<button class="btn btn-gold btn-sm" data-guest-ticket="${r.id}">Ver mi ticket</button>` : ""}
      ${isGuest && g?.status === "ACCEPTED_PENDING_PAYMENT" && !started ? `<button class="btn btn-gold btn-sm" data-pay-guest="${g.id}" data-amount="${g.shareAmount}">Pagar mi parte</button>` : ""}
      ${r.isHost && holdAlive ? `<a class="btn btn-gold btn-sm" href="#/reservar?resume=${r.id}">Completar pago</a>` : ""}
      ${canChat ? `<button class="btn btn-ghost btn-sm" data-chat="${r.id}">💬 Chat de mesa</button>` : ""}
      ${r.isHost && r.status === "CONFIRMED" && !started ? `<button class="btn btn-danger btn-sm" data-cancel="${r.id}">Cancelar reserva</button>` : ""}
      ${isGuest && ["REQUESTED", "ACCEPTED_PENDING_PAYMENT"].includes(g?.status) && !started ? `<button class="btn btn-ghost btn-sm" data-leave="${g.id}">Bajarme</button>` : ""}
    </div>
  </article>`;
}

function avatarHtml(u) {
  return u?.profileImageUrl ? `<img class="avatar" src="${escapeHtml(assetSrc(u.profileImageUrl))}" alt="" />` : `<span class="avatar">${escapeHtml(initials(u?.fullName ?? "?"))}</span>`;
}

async function renderMyTables() {
  const root = $("#my-tables");
  if (!myTablesCache.length) root.innerHTML = skeleton(2);
  try {
    const { upcoming, past } = await api.get("/api/reservations/my");
    myTablesCache = [...upcoming, ...past];
    root.innerHTML = `
      <div class="section">
        <p class="section-title">Próximas</p>
        ${upcoming.length ? `<div class="grid">${upcoming.map(reservationCard).join("")}</div>` : emptyState("No tenés mesas próximas", "Reservá una mesa o sumate a una Mesa Abierta.", '<a class="btn btn-primary" href="#/reservar">Reservar mesa</a>')}
      </div>
      ${past.length ? `<div class="section"><p class="section-title">Historial</p><div class="grid">${past.map(reservationCard).join("")}</div></div>` : ""}`;
  } catch (error) {
    root.innerHTML = emptyState("No pudimos cargar tus mesas", error.message);
  }
}

/** Acciones de las tarjetas de reserva (en Mis Mesas y en el detalle). */
async function handleReservationAction(e) {
  const find = (id) => myTablesCache.find((r) => r.id === id);
  const t = e.target.closest("button");
  if (!t) return;

  if (t.dataset.ticket) return ticketFromReservation(find(t.dataset.ticket));
  if (t.dataset.guestTicket) return ticketFromReservation(find(t.dataset.guestTicket), true);
  if (t.dataset.chat) return openChat(find(t.dataset.chat));
  if (t.dataset.payGuest) return payGuestShare(t.dataset.payGuest, t.dataset.amount);

  if (t.dataset.respond) {
    await withLoading(t, async () => {
      try {
        await api.patch(`/api/guests/${t.dataset.respond}/respond`, { decision: t.dataset.decision });
        toast(t.dataset.decision === "ACCEPT" ? "Invitado aceptado: ya puede pagar su parte" : "Postulación rechazada", "success");
      } catch (error) {
        toastError(error);
      }
    });
    return refreshAfterAction();
  }

  if (t.dataset.leave) {
    if (!(await confirmDialog({ title: "¿Bajarte de la mesa?", message: "Tu postulación se cancela.", confirmText: "Sí, bajarme", danger: true }))) return;
    try {
      await api.post(`/api/guests/${t.dataset.leave}/cancel`);
      toast("Listo, te bajaste de la mesa", "info");
    } catch (error) {
      toastError(error);
    }
    return refreshAfterAction();
  }

  if (t.dataset.cancel) {
    const id = t.dataset.cancel;
    try {
      const quote = await api.get(`/api/reservations/${id}/cancel-quote`);
      const ok = await confirmDialog({
        title: "Cancelar reserva",
        danger: true,
        confirmText: "Cancelar reserva",
        cancelText: "Mantener",
        message: `
          <p>Faltan <strong>${quote.hoursBefore} h</strong> para el evento.</p>
          <div class="alert ${quote.refundPercent === 100 ? "alert-success" : quote.refundPercent ? "alert-warning" : "alert-danger"}">
            Te corresponde un reintegro del <strong>${quote.refundPercent}%</strong>: ${formatARS(quote.refundAmount)} de ${formatARS(quote.amountPaid)} pagados.
          </div>
          <p class="small muted">Si usaste Kluby Points se devuelven en la misma proporción. Los invitados que pagaron recuperan el 100%.</p>`,
      });
      if (!ok) return;
      const res = await api.post(`/api/reservations/${id}/cancel`);
      toast(`Reserva cancelada. Reintegro: ${formatARS(res.refund.amount)}${res.pointsRestored ? ` y ${res.pointsRestored} pts` : ""}`, "success", 6000);
    } catch (error) {
      toastError(error);
    }
    return refreshAfterAction();
  }
}

let detailModal = null;
async function refreshAfterAction() {
  await renderMyTables();
  refreshBell();
  if (detailModal?.reservationId) {
    const r = myTablesCache.find((x) => x.id === detailModal.reservationId);
    if (r) detailModal.body.innerHTML = reservationCard(r);
  }
  if (parseHash().view === "mesas-abiertas") renderOpenTables();
}

$("#my-tables").addEventListener("click", handleReservationAction);
bindFlyerLightbox($("#my-tables"));

async function openReservationDetail(id, { openChat: chat = false } = {}) {
  let r = myTablesCache.find((x) => x.id === id);
  if (!r) {
    try {
      r = (await api.get(`/api/reservations/${id}`)).reservation;
      myTablesCache.push(r);
    } catch (error) {
      return toastError(error);
    }
  }
  detailModal?.close();
  detailModal = openModal({ title: "Detalle de la reserva", size: "lg", content: reservationCard(r), onClose: () => (detailModal = null) });
  detailModal.reservationId = id;
  detailModal.body.addEventListener("click", handleReservationAction);
  bindFlyerLightbox(detailModal.body);
  if (chat && ["CONFIRMED", "CHECKED_IN"].includes(r.status)) openChat(r);
}

// ── Chat de mesa ──
function openChat(r) {
  let lastAt = null;
  let timer = null;
  const modal = openModal({
    title: `Chat · Mesa ${r.table.label}`,
    content: `
      <p class="muted small">${escapeHtml(r.event.name)} · solo el anfitrión e invitados aceptados ven estos mensajes.</p>
      <div class="chat" data-messages><p class="muted small">Cargando…</p></div>
      <form class="chat-form" data-form>
        <input class="input" name="content" maxlength="1000" placeholder="Escribí un mensaje…" autocomplete="off" required />
        <button class="btn btn-primary" type="submit">Enviar</button>
      </form>`,
    onClose: () => clearInterval(timer),
  });
  const box = $("[data-messages]", modal.body);
  const append = (messages, replace = false) => {
    if (replace) box.innerHTML = messages.length ? "" : '<p class="muted small center" data-empty>Todavía no hay mensajes. ¡Rompé el hielo!</p>';
    if (messages.length) $("[data-empty]", box)?.remove();
    box.insertAdjacentHTML(
      "beforeend",
      messages
        .map(
          (m) => `<div class="bubble ${m.isMine ? "is-mine" : ""}">${m.isMine ? "" : `<span class="who">${escapeHtml(m.sender.fullName)}</span>`}${escapeHtml(m.content)}<time>${new Date(m.createdAt).toLocaleTimeString("es-AR", { hour: "2-digit", minute: "2-digit" })}</time></div>`,
        )
        .join(""),
    );
    if (messages.length) {
      lastAt = messages[messages.length - 1].createdAt;
      box.scrollTop = box.scrollHeight;
    }
  };
  const poll = async (initial = false) => {
    try {
      const qs = !initial && lastAt ? `?after=${encodeURIComponent(lastAt)}` : "";
      const { messages } = await api.get(`/api/reservations/${r.id}/chat${qs}`);
      append(messages, initial);
    } catch (error) {
      if (initial) box.innerHTML = `<p class="muted">${escapeHtml(error.message)}</p>`;
    }
  };
  poll(true);
  timer = setInterval(() => poll(false), 4000);
  $("[data-form]", modal.body).addEventListener("submit", async (e) => {
    e.preventDefault();
    const input = e.currentTarget.elements.content;
    const content = input.value.trim();
    if (!content) return;
    input.value = "";
    try {
      const { message } = await api.post(`/api/reservations/${r.id}/chat`, { content });
      append([message]);
    } catch (error) {
      input.value = content;
      toastError(error);
    }
  });
}

// ── Pago de la parte del invitado ──
function payGuestShare(guestId, amount) {
  const modal = openModal({
    title: "Pagar mi parte",
    size: "sm",
    content: `
      <p>Tu parte de la mesa es <span class="price" style="font-size:1.3rem">${formatARS(amount)}</span>.</p>
      <p class="muted small">Al pagar recibís tu propio ticket QR para entrar.</p>
      <div class="stack" style="margin-top:14px">
        <button class="btn btn-gold btn-block btn-lg" data-provider="DEMO">Confirmar pago directo</button>
        <button class="btn btn-mp btn-block btn-lg" data-provider="MERCADOPAGO">Pagar con Mercado Pago</button>
      </div>`,
  });
  modal.body.addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-provider]");
    if (!btn) return;
    await withLoading(btn, async () => {
      try {
        const res = await api.post(`/api/guests/${guestId}/pay`, { provider: btn.dataset.provider });
        if (res.status === "PENDING" && res.checkoutUrl) {
          location.href = res.checkoutUrl;
          return;
        }
        modal.close();
        toast("¡Pago confirmado! Ya tenés tu lugar.", "success");
        await refreshAfterAction();
        const r = myTablesCache.find((x) => x.myGuest?.id === guestId);
        if (r) ticketFromReservation(r, true);
      } catch (error) {
        if (error.status === 503) toast("Mercado Pago no está disponible en este entorno. Usá el pago directo.", "warning", 6000);
        else toastError(error);
      }
    });
  });
}

// ═════════════════════════════ Mesas Abiertas ═════════════════════════════

async function renderOpenTables() {
  const root = $("#open-tables");
  root.innerHTML = skeleton(2);
  try {
    const { openTables } = await api.get("/api/reservations/open");
    if (!openTables.length) {
      root.innerHTML = emptyState("No hay Mesas Abiertas por ahora", "Cuando reserves podés abrir tu mesa a otros invitados.", '<a class="btn btn-primary" href="#/reservar">Reservar y abrir mi mesa</a>');
      return;
    }
    root.innerHTML = `<div class="grid grid-2">${openTables
      .map((o) => {
        let action = "";
        if (o.isMine) action = '<a class="btn btn-ghost btn-sm" href="#/mis-mesas">Es tu mesa · gestionar</a>';
        else if (o.myApplicationStatus === "REQUESTED") action = statusBadge("REQUESTED") + ' <span class="muted small">Esperando al anfitrión</span>';
        else if (o.myApplicationStatus === "ACCEPTED_PENDING_PAYMENT") action = `<button class="btn btn-gold btn-sm" data-pay-guest="${o.myGuestId}" data-amount="${o.shareAmount}">Pagar mi parte</button>`;
        else if (o.myApplicationStatus === "CONFIRMED") action = `<button class="btn btn-gold btn-sm" data-open-ticket="${o.id}">Ver mi ticket</button>`;
        else if (o.myApplicationStatus === "REJECTED") action = statusBadge("REJECTED");
        else action = `<button class="btn btn-primary btn-sm" data-apply="${o.id}" ${o.spotsLeft ? "" : "disabled"}>Postularme</button>`;
        return `
          <article class="card">
            <div class="event-card">
              ${flyerThumb({ ...o.event, club: o.club })}
              <div>
                <div class="row"><span class="badge badge-violet">${escapeHtml(o.event.genre)}</span><span class="badge ${o.spotsLeft ? "badge-success" : "badge-danger"}">${o.spotsLeft} de ${o.maxGuests} lugares</span></div>
                <h3 style="margin-top:8px">${escapeHtml(o.event.name)}</h3>
                <div class="meta">
                  <span>📍 ${escapeHtml(o.club.name)}</span>
                  <span>📅 ${escapeHtml(formatDay(o.event.date))} · ${escapeHtml(o.event.startTime)}</span>
                  <span>🪑 Mesa ${escapeHtml(o.table.label)}${o.table.floor ? " · " + escapeHtml(o.table.floor.name) : ""}</span>
                </div>
                <div class="row" style="margin-bottom:10px">${avatarHtml(o.host)}<span class="small">Anfitrión: <strong>${escapeHtml(o.host.fullName)}</strong></span></div>
                <div class="row-between"><span class="small">Tu parte <span class="price">${formatARS(o.shareAmount)}</span></span><div class="row">${action}</div></div>
              </div>
            </div>
          </article>`;
      })
      .join("")}</div>`;
    root.dataset.items = JSON.stringify(openTables.map((o) => ({ id: o.id, ticket: o.myTicketCode, event: o.event, club: o.club, table: o.table })));
  } catch (error) {
    root.innerHTML = emptyState("No pudimos cargar las Mesas Abiertas", error.message);
  }
}

$("#open-tables").addEventListener("click", async (e) => {
  const apply = e.target.closest("[data-apply]");
  if (apply) {
    const modal = openModal({
      title: "Postularme a la mesa",
      size: "sm",
      content: `
        <label class="field"><span>Mensaje para el anfitrión (opcional)</span><textarea name="message" maxlength="500" placeholder="Ej: Somos 1, llego a la 1 am"></textarea></label>
        <button class="btn btn-primary btn-block" data-send>Enviar postulación</button>`,
    });
    $("[data-send]", modal.body).addEventListener("click", async (ev) => {
      await withLoading(ev.currentTarget, async () => {
        try {
          const message = $("textarea", modal.body).value.trim();
          await api.post(`/api/reservations/${apply.dataset.apply}/apply`, message ? { message } : {});
          modal.close();
          toast("¡Postulación enviada! Te avisamos cuando el anfitrión responda.", "success", 5000);
          renderOpenTables();
        } catch (error) {
          toastError(error);
        }
      });
    });
    return;
  }
  const pay = e.target.closest("[data-pay-guest]");
  if (pay) return payGuestShare(pay.dataset.payGuest, pay.dataset.amount);
  const ticket = e.target.closest("[data-open-ticket]");
  if (ticket) {
    const items = JSON.parse($("#open-tables").dataset.items || "[]");
    const o = items.find((x) => x.id === ticket.dataset.openTicket);
    if (o?.ticket) openTicket({ code: o.ticket, kind: "Invitado", eventName: o.event.name, clubName: o.club.name, tableLabel: o.table.label, date: o.event.date, startTime: o.event.startTime });
  }
});
bindFlyerLightbox($("#open-tables"));

// ═════════════════════════════ Perfil ═════════════════════════════

async function renderProfile(tab) {
  const root = freshContainer("#profile");
  root.innerHTML = skeleton(2);
  try {
    const data = await refreshMe();
    me = data.user;
    renderHeader();
    const balances = await api.get("/api/loyalty/balances");
    root.innerHTML = `
      <div class="layout-split">
        <div class="stack">
          <section class="card">
            <div class="profile-head">
              <button class="avatar-edit" data-avatar aria-label="Cambiar foto de perfil">
                ${me.profileImageUrl ? `<img class="avatar avatar-xl" src="${escapeHtml(assetSrc(me.profileImageUrl))}" alt="" />` : `<span class="avatar avatar-xl">${escapeHtml(initials(me.fullName))}</span>`}
              </button>
              <div><h2 style="margin:0">${escapeHtml(me.fullName)}</h2><span class="muted small">${escapeHtml(me.email)}</span></div>
            </div>
            <form data-profile-form>
              <label class="field"><span>Nombre completo</span><input name="fullName" value="${escapeHtml(me.fullName)}" required /></label>
              <label class="field"><span>Teléfono</span><input name="phone" type="tel" value="${escapeHtml(me.phone)}" required /></label>
              <label class="field"><span>DNI (opcional)</span><input name="dni" inputmode="numeric" value="${escapeHtml(me.dni ?? "")}" placeholder="Solo lo ves vos" /></label>
              <button class="btn btn-primary btn-block" type="submit">Guardar cambios</button>
            </form>
          </section>
          <section class="card">
            <h3>Cambiar contraseña</h3>
            <form data-password-form>
              <label class="field"><span>Contraseña actual</span><input name="currentPassword" type="password" autocomplete="current-password" required /></label>
              <label class="field"><span>Nueva contraseña</span><input name="newPassword" type="password" minlength="8" autocomplete="new-password" required /></label>
              <button class="btn btn-ghost btn-block" type="submit">Actualizar contraseña</button>
            </form>
          </section>
          <button class="btn btn-danger btn-block" data-logout>Cerrar sesión</button>
        </div>

        <section class="card" id="mis-puntos">
          <div class="row-between"><h3>⭐ Mis Kluby Points</h3><span class="points-pill">${formatNumber(balances.totalPoints)} pts</span></div>
          <p class="muted small">Cada boliche tiene sus propios puntos. Los sumás al cerrar tu mesa (${balances.rules.earnPercent}% del consumo) y los canjeás en el checkout.</p>
          ${
            balances.balances.length
              ? `<div class="list">${balances.balances
                  .map(
                    (b) => `<button class="list-item points-card" data-points-club="${b.clubId}" style="cursor:pointer;color:inherit;text-align:left;width:100%">
                      <div class="row">${clubLogo({ name: b.clubName, logoUrl: b.logoUrl })}<div><strong>${escapeHtml(b.clubName)}</strong><div class="tiny muted">1 pt = ${formatARS(b.pointValue)} · equivale a ${formatARS(b.valueArs)}</div></div></div>
                      <span class="points-value">${formatNumber(b.points)}</span>
                    </button>`,
                  )
                  .join("")}</div>`
              : emptyState("Todavía no tenés puntos", "Reservá y cerrá tu mesa para empezar a sumar.")
          }
        </section>
      </div>`;

    if (tab === "puntos") $("#mis-puntos").scrollIntoView({ behavior: "smooth" });

    $("[data-avatar]", root).addEventListener("click", async () => {
      const dataUrl = await openImageCropper({ aspect: 1, outputWidth: 512, title: "Foto de perfil (1:1)" });
      if (!dataUrl) return;
      try {
        toast("Subiendo foto…", "info");
        const url = await uploadImage(dataUrl);
        const { user: updated } = await api.patch("/api/users/me", { profileImageUrl: url });
        setSession(null, updated);
        me = updated;
        toast("Foto actualizada", "success");
        renderProfile();
      } catch (error) {
        toastError(error);
      }
    });

    $("[data-profile-form]", root).addEventListener("submit", async (e) => {
      e.preventDefault();
      const f = e.currentTarget;
      const body = { fullName: f.elements.fullName.value.trim(), phone: f.elements.phone.value.trim() };
      const dni = f.elements.dni.value.trim();
      body.dni = dni ? dni : null;
      await withLoading(f.querySelector("button"), async () => {
        try {
          const { user: updated } = await api.patch("/api/users/me", body);
          setSession(null, updated);
          me = updated;
          renderHeader();
          toast("Perfil actualizado", "success");
        } catch (error) {
          toastError(error);
        }
      });
    });

    $("[data-password-form]", root).addEventListener("submit", async (e) => {
      e.preventDefault();
      const f = e.currentTarget;
      await withLoading(f.querySelector("button"), async () => {
        try {
          await api.patch("/api/users/me", { currentPassword: f.elements.currentPassword.value, newPassword: f.elements.newPassword.value });
          f.reset();
          toast("Contraseña actualizada", "success");
        } catch (error) {
          toastError(error);
        }
      });
    });

    $("[data-logout]", root).addEventListener("click", logout);

    root.addEventListener("click", async (e) => {
      const btn = e.target.closest("[data-points-club]");
      if (!btn) return;
      const modal = openModal({ title: "Movimientos de puntos", content: skeleton(1) });
      try {
        const d = await api.get(`/api/loyalty/balances?clubId=${btn.dataset.pointsClub}`);
        modal.body.innerHTML = `
          <div class="row-between" style="margin-bottom:12px"><strong>${escapeHtml(d.clubName)}</strong><span class="points-pill">${formatNumber(d.points)} pts · ${formatARS(d.valueArs)}</span></div>
          ${
            d.transactions.length
              ? `<div class="list">${d.transactions
                  .map(
                    (t) => `<div class="list-item"><div class="grow"><strong>${t.type === "EARNED" ? "Sumaste" : "Canjeaste"}</strong><div class="tiny muted">${formatDateTime(t.createdAt)}${t.reservationId ? " · reserva" : " · ajuste"}</div></div>
                      <span class="${t.type === "EARNED" ? "gold" : "muted"}" style="font-weight:800">${t.type === "EARNED" ? "+" : "−"}${formatNumber(t.points)}</span></div>`,
                  )
                  .join("")}</div>`
              : '<p class="muted">Sin movimientos.</p>'
          }`;
      } catch (error) {
        modal.body.innerHTML = `<p class="muted">${escapeHtml(error.message)}</p>`;
      }
    });
  } catch (error) {
    root.innerHTML = emptyState("No pudimos cargar tu perfil", error.message);
  }
}

// ═════════════════════════════ Botones de actualizar ═════════════════════════════

document.addEventListener("click", (e) => {
  const r = e.target.closest("[data-refresh]");
  if (!r) return;
  if (r.dataset.refresh === "mis-mesas") {
    withLoading(r, async () => {
      // Antes de releer, se le pide al servidor que revise en Mercado Pago los pagos que siguen pendientes.
      const sync = await api.post("/api/payments/mercadopago/sync", {}).catch(() => null);
      await renderMyTables();
      toast(sync?.updated ? "¡Listo! Encontramos pagos acreditados y actualizamos tus mesas." : "Mesas actualizadas", "success");
    });
  }
  if (r.dataset.refresh === "mesas-abiertas") withLoading(r, () => renderOpenTables());
});

// ═════════════════════════════ Vuelta de Mercado Pago ═════════════════════════════

/** Limpia ?reserva=&pago= de la URL (sincrónico) y devuelve la tarea de seguimiento, o null. */
function takePaymentReturn() {
  const params = new URLSearchParams(location.search);
  const reservationId = params.get("reserva");
  const result = params.get("pago");
  // Mercado Pago agrega payment_id (y collection_id, su alias viejo) a la back_url.
  const mpPaymentId = params.get("payment_id") || params.get("collection_id");
  if (!reservationId) return null;
  history.replaceState(null, "", result === "aprobado" ? "app.html#/mis-mesas" : `app.html#/reserva/${reservationId}`);
  return () => followPaymentReturn(reservationId, result, mpPaymentId);
}

async function followPaymentReturn(reservationId, result, mpPaymentId) {
  if (result === "rechazado") {
    toast("El pago fue rechazado. Podés intentar de nuevo mientras la mesa siga retenida.", "error", 6000);
    return true;
  }
  if (result === "pendiente") {
    toast("Tu pago quedó pendiente. Te avisamos cuando se acredite.", "warning", 6000);
    return true;
  }
  if (result === "aprobado") {
    toast("Pago recibido. Confirmando tu reserva…", "info");
    // El webhook puede tardar unos segundos: se consulta el estado hasta 30 s.
    // Mientras tanto se le pide al servidor que verifique el pago directo en Mercado Pago.
    for (let i = 0; i < 10; i++) {
      if (mpPaymentId && i % 3 === 0) {
        await api.post("/api/payments/mercadopago/sync", { mpPaymentId }).catch(() => {});
      }
      try {
        const { reservation } = await api.get(`/api/reservations/${reservationId}`);
        const hostOk = reservation.isHost && ["CONFIRMED", "CHECKED_IN"].includes(reservation.status);
        const guestOk = !reservation.isHost && reservation.myGuest?.status === "CONFIRMED";
        if (hostOk || guestOk) {
          toast("¡Reserva confirmada!", "success");
          ticketFromReservation(reservation, guestOk);
          await renderMyTables();
          return true;
        }
      } catch {
        /* reintenta */
      }
      await new Promise((resolve) => setTimeout(resolve, 3000));
    }
    toast("Todavía no recibimos la confirmación de Mercado Pago. Revisá Mis Mesas en unos minutos.", "warning", 7000);
  }
  return true;
}

// ═════════════════════════════ Inicio ═════════════════════════════

(async function init() {
  if (!user) return;
  renderHeader();
  api.get("/api/plans", { auth: false }).then((p) => (plansInfo = p)).catch(() => {});
  refreshMe()
    .then((d) => {
      me = d.user;
      renderHeader();
    })
    .catch(() => {});
  refreshBell();
  setInterval(refreshBell, 30000);
  const follow = takePaymentReturn();
  route();
  if (follow) follow();
})();

// Exportado para depuración desde la consola.
window.kluby = { getUser, navigate };
