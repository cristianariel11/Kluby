// Portal de Puerta: check-in por QR (cámara o código manual) y cierre de mesas con acreditación de Kluby Points.
import { api, assetSrc } from "./kluby-api.js";
import { $, $$, confirmDialog, emptyState, escapeHtml, formatDay, formatNumber, initials, skeleton, toast, toastError, withLoading } from "./kluby-ui.js";
import { guardPage, loadMyClubs, loadScript, pickOperatingEvent, remember, renderUserMenu } from "./portal.js";

const HTML5_QRCODE = "https://unpkg.com/html5-qrcode@2.3.8/html5-qrcode.min.js";
const state = { user: null, clubs: [], club: null, events: [], event: null, filter: "CHECKED_IN", rows: [], timer: null };
const scanner = { active: false, stream: null, loop: null, html5: null, lastCode: null, lastAt: 0, busy: false };

const time = (v) => new Date(v).toLocaleTimeString("es-AR", { hour: "2-digit", minute: "2-digit", timeZone: "America/Argentina/Buenos_Aires" });
const avatarHtml = (u) =>
  u?.profileImageUrl ? `<img class="avatar" src="${escapeHtml(assetSrc(u.profileImageUrl))}" alt="" />` : `<span class="avatar">${escapeHtml(initials(u?.fullName ?? "?"))}</span>`;

// ═════════════════════════════ Boliche y evento ═════════════════════════════

async function loadEvents() {
  const select = $("#event-select");
  if (!state.club) {
    select.innerHTML = "";
    $("#tables-list").innerHTML = emptyState(
      "No estás vinculado a ningún boliche",
      "Pedile al dueño un código de equipo de Puerta y canjealo desde la pantalla de ingreso (login.html?invitacion=CODIGO).",
    );
    return;
  }
  const { events } = await api.get(`/api/clubs/${state.club.id}/events`);
  const now = Date.now();
  // Noches de hoy en adelante y la de ayer (por si el evento sigue de madrugada).
  state.events = events.filter((e) => new Date(e.endsAt).getTime() > now - 24 * 3_600_000).sort((a, b) => new Date(a.startsAt) - new Date(b.startsAt));
  if (!state.events.length) state.events = events.slice(0, 5);
  const saved = remember.get(`door-event-${state.club.id}`);
  const operating = pickOperatingEvent(state.events);
  state.event = state.events.find((e) => e.id === saved && new Date(e.endsAt).getTime() > now) ?? operating;
  select.innerHTML = state.events.length
    ? state.events
        .map((e) => {
          const live = new Date(e.startsAt).getTime() - 2 * 3_600_000 <= now && new Date(e.endsAt).getTime() >= now;
          return `<option value="${e.id}" ${e.id === state.event?.id ? "selected" : ""}>${live ? "🔴 " : ""}${escapeHtml(formatDay(e.date))} · ${escapeHtml(e.name)} (${e.startTime}–${e.endTime})</option>`;
        })
        .join("")
    : '<option value="">Sin eventos</option>';
}

// ═════════════════════════════ Listado de mesas de la noche ═════════════════════════════

async function loadTables() {
  if (!state.event) {
    $("#tables-list").innerHTML = emptyState("Elegí un evento", "");
    $("#door-kpis").innerHTML = "";
    return;
  }
  try {
    const { reservations } = await api.get(`/api/events/${state.event.id}/reservations`);
    state.rows = reservations;
    renderTables();
    $("#list-updated").textContent = `Actualizado ${new Date().toLocaleTimeString("es-AR", { hourCycle: "h23" })}`;
  } catch (error) {
    $("#tables-list").innerHTML = emptyState("No pudimos cargar las mesas", error.message);
  }
}

function renderTables() {
  const count = (s) => state.rows.filter((r) => r.status === s).length;
  const inside = count("CHECKED_IN");
  const pending = count("CONFIRMED");
  const closed = count("COMPLETED");
  const guestsInside = state.rows.reduce((acc, r) => acc + r.guests.filter((g) => g.checkedInAt).length, 0);
  $("#door-kpis").innerHTML = `
    <div class="kpi is-green"><span class="kpi-label">Adentro</span><span class="kpi-value">${inside}</span><span class="kpi-hint">${guestsInside} invitados ingresados</span></div>
    <div class="kpi is-gold"><span class="kpi-label">Por llegar</span><span class="kpi-value">${pending}</span></div>
    <div class="kpi is-violet"><span class="kpi-label">Cerradas</span><span class="kpi-value">${closed}</span></div>
    <div class="kpi"><span class="kpi-label">Total vendidas</span><span class="kpi-value">${inside + pending + closed}</span></div>`;
  $$("#list-filter [data-filter]").forEach((b) => {
    const n = count(b.dataset.filter);
    b.classList.toggle("is-active", b.dataset.filter === state.filter);
    b.textContent = `${{ CHECKED_IN: "Adentro", CONFIRMED: "Por llegar", COMPLETED: "Cerradas" }[b.dataset.filter]} (${n})`;
  });

  const list = state.rows
    .filter((r) => r.status === state.filter)
    .sort((a, b) => (state.filter === "CHECKED_IN" ? new Date(b.checkedInAt) - new Date(a.checkedInAt) : a.table.label.localeCompare(b.table.label, "es", { numeric: true })));
  const empty = {
    CHECKED_IN: ["Todavía no ingresó ninguna mesa", "Escaneá el QR del anfitrión para registrar el ingreso."],
    CONFIRMED: ["No quedan mesas por llegar", ""],
    COMPLETED: ["No hay mesas cerradas", "Al cerrar una mesa se acreditan los Kluby Points al anfitrión."],
  }[state.filter];
  $("#tables-list").innerHTML = list.length
    ? `<div class="list">${list
        .map((r) => {
          const guests = r.guests.filter((g) => g.status === "CONFIRMED");
          return `<div class="list-item" style="align-items:flex-start">
            ${avatarHtml(r.user)}
            <div class="grow">
              <div class="row-between"><strong>Mesa ${escapeHtml(r.table.label)}</strong>${r.mode === "OPEN_TABLE" ? '<span class="badge badge-violet">Mesa Abierta</span>' : ""}</div>
              <div class="small">${escapeHtml(r.user.fullName)} · ${escapeHtml(r.table.floor?.name ?? "")} · ${r.table.capacity} personas</div>
              ${guests.length ? `<div class="tiny muted">Invitados: ${guests.map((g) => `${escapeHtml(g.user.fullName.split(" ")[0])}${g.checkedInAt ? " ✓" : ""}`).join(", ")}</div>` : ""}
              ${r.checkedInAt ? `<div class="tiny muted">Ingresó ${time(r.checkedInAt)}</div>` : ""}
              ${r.status === "CHECKED_IN" ? `<button class="btn btn-gold btn-sm" style="margin-top:8px" data-complete="${r.id}">Cerrar mesa</button>` : ""}
            </div>
          </div>`;
        })
        .join("")}</div>`
    : emptyState(empty[0], empty[1]);
}

$("#list-filter").addEventListener("click", (e) => {
  const b = e.target.closest("[data-filter]");
  if (!b) return;
  state.filter = b.dataset.filter;
  renderTables();
});

$("#tables-list").addEventListener("click", async (e) => {
  const btn = e.target.closest("[data-complete]");
  if (!btn) return;
  const r = state.rows.find((x) => x.id === btn.dataset.complete);
  const ok = await confirmDialog({
    title: `Cerrar mesa ${r.table.label}`,
    message: `<p>Se marca como <strong>completada</strong> y se acreditan los Kluby Points a <strong>${escapeHtml(r.user.fullName)}</strong>. No se puede deshacer.</p>`,
    confirmText: "Cerrar mesa",
  });
  if (!ok) return;
  await withLoading(btn, async () => {
    try {
      const res = await api.post(`/api/reservations/${r.id}/complete`);
      toast(res.pointsEarned ? `Mesa ${r.table.label} cerrada · +${formatNumber(res.pointsEarned)} Kluby Points para ${r.user.fullName.split(" ")[0]}` : `Mesa ${r.table.label} cerrada`, "success", 5000);
      await loadTables();
    } catch (error) {
      toastError(error);
    }
  });
});

$("#refresh").addEventListener("click", loadTables);

// ═════════════════════════════ Validación de códigos ═════════════════════════════

function feedback(ok) {
  try {
    navigator.vibrate?.(ok ? 120 : [80, 60, 80, 60, 80]);
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.frequency.value = ok ? 880 : 220;
    osc.type = ok ? "sine" : "square";
    gain.gain.value = 0.08;
    osc.connect(gain).connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + (ok ? 0.15 : 0.45));
    osc.onended = () => ctx.close();
  } catch {
    /* sin audio */
  }
}

function showResult({ ok, title, subtitle, rows = [], icon }) {
  $("#scan-result").innerHTML = `
    <div class="scan-result ${ok ? "is-valid" : "is-invalid"}">
      <div class="scan-icon">${icon ?? (ok ? "✅" : "⛔")}</div>
      <h2>${escapeHtml(title)}</h2>
      ${subtitle ? `<p style="margin:0;font-weight:600">${escapeHtml(subtitle)}</p>` : ""}
      ${rows.length ? `<dl class="kv">${rows.map(([k, v]) => `<dt>${escapeHtml(k)}</dt><dd>${escapeHtml(v)}</dd>`).join("")}</dl>` : ""}
    </div>`;
  feedback(ok);
  $("#scan-result").scrollIntoView({ behavior: "smooth", block: "nearest" });
}

async function checkCode(rawValue) {
  const raw = String(rawValue ?? "").trim();
  if (!raw) return;
  if (/invitacion=/i.test(raw) || /^https?:\/\//i.test(raw)) {
    return showResult({ ok: false, title: "QR NO VÁLIDO", subtitle: "Es un link de invitación de RRPP, no un ticket de mesa." });
  }
  const code = raw.toUpperCase().replace(/\s+/g, "");
  if (code.length < 4) return showResult({ ok: false, title: "CÓDIGO INVÁLIDO", subtitle: "El código es demasiado corto." });
  if (scanner.busy) return;
  scanner.busy = true;
  try {
    const res = await api.post("/api/reservations/checkin", { code, eventId: state.event?.id });
    const r = res.reservation;
    const base = [
      ["Mesa", `${r.table}${r.floor ? ` · ${r.floor}` : ""}`],
      ["Evento", r.event],
    ];
    if (res.type === "GUEST") {
      if (res.alreadyCheckedIn) {
        showResult({ ok: false, icon: "⚠️", title: "TICKET YA UTILIZADO", subtitle: `${res.guest.user.fullName} ya ingresó a las ${time(res.checkedInAt)}`, rows: [...base, ["Anfitrión", r.host?.fullName ?? ""]] });
      } else {
        showResult({ ok: true, title: "ACCESO PERMITIDO", subtitle: `Invitado de Mesa Abierta: ${res.guest.user.fullName}`, rows: [...base, ["Anfitrión", r.host?.fullName ?? ""], ["Código", code]] });
      }
    } else if (res.alreadyCheckedIn) {
      showResult({ ok: false, icon: "⚠️", title: "CÓDIGO YA UTILIZADO", subtitle: `La mesa ${r.table} ya ingresó a las ${time(res.checkedInAt)}`, rows: [...base, ["Anfitrión", r.host?.fullName ?? ""]] });
    } else {
      showResult({
        ok: true,
        title: "ACCESO PERMITIDO",
        subtitle: `Anfitrión: ${r.host?.fullName ?? ""}`,
        rows: [...base, ["Capacidad", `${r.capacity} personas`], ["Modalidad", r.mode === "OPEN_TABLE" ? `Mesa Abierta (hasta ${r.maxGuests} invitados)` : "Estándar"], ["Código", code]],
      });
    }
    loadTables();
  } catch (error) {
    const reasons = {
      404: "Código inexistente: no corresponde a ninguna reserva",
      403: "Este código es de otro boliche",
    };
    showResult({ ok: false, title: "ACCESO DENEGADO", subtitle: error.status === 404 ? reasons[404] : error.status === 403 ? reasons[403] : error.message, rows: [["Código", code]] });
  } finally {
    scanner.busy = false;
  }
}

$("#manual-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const input = $("#manual-code");
  await withLoading(e.currentTarget.querySelector("button"), () => checkCode(input.value));
  input.value = "";
  input.focus();
});

// ═════════════════════════════ Cámara: BarcodeDetector nativo o Html5Qrcode ═════════════════════════════

function onDetected(text) {
  const now = Date.now();
  // Evita validar el mismo QR muchas veces mientras sigue frente a la cámara.
  if (text === scanner.lastCode && now - scanner.lastAt < 5000) return;
  scanner.lastCode = text;
  scanner.lastAt = now;
  checkCode(text);
}

async function startNative(box) {
  const formats = (await window.BarcodeDetector.getSupportedFormats?.()) ?? ["qr_code"];
  if (!formats.includes("qr_code")) throw new Error("sin qr_code");
  const detector = new window.BarcodeDetector({ formats: ["qr_code"] });
  scanner.stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" } }, audio: false });
  const video = document.createElement("video");
  video.setAttribute("playsinline", "");
  video.muted = true;
  video.srcObject = scanner.stream;
  box.append(video);
  box.insertAdjacentHTML("beforeend", '<div class="scanner-frame"></div>');
  await video.play();
  scanner.loop = setInterval(async () => {
    if (scanner.busy || video.readyState < 2) return;
    try {
      const codes = await detector.detect(video);
      if (codes[0]?.rawValue) onDetected(codes[0].rawValue);
    } catch {
      /* frame no legible */
    }
  }, 250);
}

async function startHtml5(box) {
  await loadScript(HTML5_QRCODE);
  box.insertAdjacentHTML("beforeend", '<div id="html5-reader"></div>');
  scanner.html5 = new window.Html5Qrcode("html5-reader", { verbose: false });
  await scanner.html5.start(
    { facingMode: "environment" },
    { fps: 10, qrbox: (w, h) => ({ width: Math.floor(Math.min(w, h) * 0.68), height: Math.floor(Math.min(w, h) * 0.68) }) },
    (text) => onDetected(text),
    () => {},
  );
}

async function startCamera() {
  const box = $("#scanner");
  const btn = $("#camera-toggle");
  if (!window.isSecureContext && location.hostname !== "localhost") {
    return toast("La cámara requiere HTTPS. Usá el ingreso manual del código.", "warning", 6000);
  }
  btn.disabled = true;
  $("#scanner-idle").hidden = true;
  try {
    if ("BarcodeDetector" in window && navigator.mediaDevices?.getUserMedia) {
      try {
        await startNative(box);
      } catch (error) {
        if (error?.name === "NotAllowedError") throw error;
        stopTracks();
        await startHtml5(box);
      }
    } else {
      await startHtml5(box);
    }
    scanner.active = true;
    btn.textContent = "⏹ Detener cámara";
  } catch (error) {
    await stopCamera();
    const denied = error?.name === "NotAllowedError" || /permission|denied/i.test(String(error));
    toast(
      denied
        ? "Permiso de cámara denegado. Habilitalo en los ajustes del navegador o de la app y volvé a intentar."
        : "No pudimos abrir la cámara. Probá el ingreso manual del código.",
      "error",
      6000,
    );
  } finally {
    btn.disabled = false;
  }
}

function stopTracks() {
  clearInterval(scanner.loop);
  scanner.loop = null;
  scanner.stream?.getTracks().forEach((t) => t.stop());
  scanner.stream = null;
}

async function stopCamera() {
  stopTracks();
  if (scanner.html5) {
    try {
      await scanner.html5.stop();
      scanner.html5.clear();
    } catch {
      /* ya detenido */
    }
    scanner.html5 = null;
  }
  $$("#scanner video, #scanner .scanner-frame, #scanner #html5-reader").forEach((el) => el.remove());
  $("#scanner-idle").hidden = false;
  scanner.active = false;
  $("#camera-toggle").textContent = "📷 Activar cámara";
}

$("#camera-toggle").addEventListener("click", () => (scanner.active ? stopCamera() : startCamera()));
document.addEventListener("visibilitychange", () => {
  if (document.hidden && scanner.active) stopCamera();
});

// ═════════════════════════════ Selectores ═════════════════════════════

$("#club-select").addEventListener("change", async (e) => {
  state.club = state.clubs.find((c) => c.id === e.target.value) ?? null;
  remember.set("door-club", state.club?.id);
  await loadEvents();
  loadTables();
});

$("#event-select").addEventListener("change", (e) => {
  state.event = state.events.find((x) => x.id === e.target.value) ?? null;
  remember.set(`door-event-${state.club.id}`, state.event?.id);
  $("#scan-result").innerHTML = "";
  $("#tables-list").innerHTML = skeleton(1);
  loadTables();
});

// ═════════════════════════════ Inicio ═════════════════════════════

(async function init() {
  const user = await guardPage(["PUERTA", "CLUB_ADMIN", "SUPER_ADMIN"]);
  if (!user) return;
  state.user = user;
  renderUserMenu(user, { extraLinks: user.role === "PUERTA" ? "" : '<a class="btn btn-ghost btn-sm btn-block" href="panel.html">Volver al panel</a>' });
  try {
    state.clubs = (await loadMyClubs()).filter((c) => c.isActive);
    state.club = state.clubs.find((c) => c.id === remember.get("door-club")) ?? state.clubs[0] ?? null;
    const select = $("#club-select");
    select.hidden = state.clubs.length < 2;
    select.innerHTML = state.clubs.map((c) => `<option value="${c.id}" ${c.id === state.club?.id ? "selected" : ""}>${escapeHtml(c.name)}</option>`).join("");
    await loadEvents();
    await loadTables();
    state.timer = setInterval(loadTables, 15000);
  } catch (error) {
    $("#tables-list").innerHTML = emptyState("No pudimos cargar el portal", error.message);
  }
})();
