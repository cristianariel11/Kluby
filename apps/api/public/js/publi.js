// Portal Publi / RRPP: genera invitaciones por evento (EventInvite) y las comparte con link, QR y WhatsApp.
import { api } from "./kluby-api.js";
import { $, $$, copyText, emptyState, escapeHtml, formatDay, formatNumber, openModal, renderQR, skeleton, toast, toastError, withLoading } from "./kluby-ui.js";
import { qrSvg } from "./kluby-qr.js";
import { guardPage, loadMyClubs, pickOperatingEvent, remember, renderUserMenu } from "./portal.js";

const state = { user: null, clubs: [], club: null, events: [], event: null, scope: "event", invites: [] };

const inviteLink = (code) => new URL(`login.html?invitacion=${encodeURIComponent(code)}`, location.href).href;
const shareText = (invite) => {
  const ev = invite.event ?? state.event;
  return `🎉 Estás invitado a ${ev?.name ?? "la noche"}${state.club ? ` en ${state.club.name}` : ""}${ev?.date ? ` (${formatDay(ev.date)})` : ""}. Anotate con mi código ${invite.code} y reservá tu mesa en Kluby: ${inviteLink(invite.code)}`;
};

// ═════════════════════════════ Selección de boliche y evento ═════════════════════════════

function renderClubSelect() {
  const select = $("#club-select");
  select.hidden = state.clubs.length < 2;
  select.innerHTML = state.clubs.map((c) => `<option value="${c.id}" ${c.id === state.club?.id ? "selected" : ""}>${escapeHtml(c.name)}</option>`).join("");
}

async function loadEvents() {
  const eventSelect = $("#event-select");
  const hint = $("#event-hint");
  if (!state.club) {
    eventSelect.innerHTML = "";
    $("#generate").disabled = true;
    hint.textContent = "";
    $("#invites").innerHTML = emptyState(
      "No estás vinculado a ningún boliche",
      "Pedile al dueño un código de equipo de Publi y canjealo desde la pantalla de ingreso (login.html?invitacion=CODIGO).",
    );
    return;
  }
  const { events } = await api.get(`/api/clubs/${state.club.id}/events`);
  const now = Date.now();
  state.events = events.filter((e) => e.isPublished && new Date(e.endsAt).getTime() > now).sort((a, b) => new Date(a.startsAt) - new Date(b.startsAt));
  const saved = remember.get(`publi-event-${state.club.id}`);
  state.event = state.events.find((e) => e.id === saved) ?? pickOperatingEvent(state.events);
  eventSelect.innerHTML = state.events.length
    ? state.events.map((e) => `<option value="${e.id}" ${e.id === state.event?.id ? "selected" : ""}>${escapeHtml(formatDay(e.date))} · ${escapeHtml(e.name)}</option>`).join("")
    : '<option value="">No hay eventos próximos publicados</option>';
  eventSelect.disabled = !state.events.length;
  $("#generate").disabled = !state.event;
  hint.textContent = state.event
    ? `${state.event.startTime} a ${state.event.endTime} · ${state.event.genre}. Cada invitación genera un código único; los clientes que lo canjean quedan anotados en la lista del evento.`
    : "Cuando el boliche publique un evento vas a poder generar invitaciones.";
  if (!state.event && state.scope === "event") setScope("all");
}

// ═════════════════════════════ Listado de invitaciones ═════════════════════════════

async function loadInvites() {
  const box = $("#invites");
  if (!state.club) return;
  box.innerHTML = skeleton(2);
  try {
    const path = state.scope === "event" && state.event ? `/api/events/${state.event.id}/publi-invites` : `/api/invites/publi-invites?clubId=${state.club.id}`;
    const { invites } = await api.get(path);
    state.invites = invites;
    renderInvites();
  } catch (error) {
    box.innerHTML = emptyState("No pudimos cargar tus invitaciones", error.message);
  }
}

function renderInvites() {
  const box = $("#invites");
  const total = state.invites.reduce((acc, i) => acc + i.redemptions, 0);
  $("#totals").textContent = state.invites.length ? `${state.invites.length} códigos · ${formatNumber(total)} clientes vinculados` : "";
  if (!state.invites.length) {
    box.innerHTML = emptyState(
      state.scope === "event" ? "Todavía no generaste invitaciones para este evento" : "Todavía no generaste invitaciones",
      "Tocá «Generar invitación» y compartí el link o el QR con tus clientes.",
    );
    return;
  }
  const mine = (i) => i.createdBy?.id === state.user.id;
  box.innerHTML = `<div class="grid grid-2">${state.invites
    .map((i) => {
      const link = inviteLink(i.code);
      const canToggle = !i.eventEnded;
      return `<article class="card invite-card ${i.isActive && !i.eventEnded ? "" : "is-inactive"}" data-invite="${i.id}">
        <button class="invite-qr" data-qr="${i.id}" aria-label="Ver QR de ${escapeHtml(i.code)}"></button>
        <div class="stack" style="gap:8px;min-width:0">
          <div class="row-between">
            <span class="ticket-code" style="font-size:1.15rem">${escapeHtml(i.code)}</span>
            <span class="badge ${i.redemptions ? "badge-gold" : "badge-muted"}">👥 ${formatNumber(i.redemptions)}</span>
          </div>
          <div class="small"><strong>${escapeHtml(i.event.name)}</strong> · ${escapeHtml(formatDay(i.event.date))}${mine(i) ? "" : ` · <span class="muted">de ${escapeHtml(i.createdBy?.fullName ?? "otro publi")}</span>`}</div>
          <span class="invite-link">${escapeHtml(link)}</span>
          <div class="row" style="gap:6px">
            <button class="btn btn-ghost btn-sm" data-copy="${i.id}">Copiar link</button>
            <a class="btn btn-whatsapp btn-sm" href="https://wa.me/?text=${encodeURIComponent(shareText(i))}" target="_blank" rel="noopener">Compartir por WhatsApp</a>
          </div>
          <label class="switch">
            <span class="small">${i.eventEnded ? "Evento finalizado" : i.isActive ? "Código activo" : "Código desactivado"}</span>
            <input type="checkbox" data-toggle="${i.id}" ${i.isActive ? "checked" : ""} ${canToggle ? "" : "disabled"} />
          </label>
        </div>
      </article>`;
    })
    .join("")}</div>`;
  state.invites.forEach((i) => renderQR($(`[data-qr="${i.id}"]`, box), inviteLink(i.code), 84));
}

function setScope(scope) {
  state.scope = scope;
  $$("#scope [data-scope]").forEach((b) => b.classList.toggle("is-active", b.dataset.scope === scope));
}

// ═════════════════════════════ QR grande + descarga PNG ═════════════════════════════

async function qrPng(invite) {
  const size = 720;
  const pad = 48;
  const footer = 120;
  const svg = qrSvg(inviteLink(invite.code), { size, dark: "#000000", light: "#ffffff" });
  const img = new Image();
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await img.decode();
  const canvas = document.createElement("canvas");
  canvas.width = size + pad * 2;
  canvas.height = size + pad * 2 + footer;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, pad, pad, size, size);
  ctx.fillStyle = "#111111";
  ctx.textAlign = "center";
  ctx.font = "bold 44px Arial, sans-serif";
  ctx.fillText(invite.code, canvas.width / 2, size + pad + 62);
  ctx.font = "26px Arial, sans-serif";
  ctx.fillStyle = "#555555";
  ctx.fillText(`${invite.event.name} · ${formatDay(invite.event.date)}`.slice(0, 48), canvas.width / 2, size + pad + 104);
  return new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
}

function openQr(invite) {
  const modal = openModal({
    title: `Invitación ${invite.code}`,
    size: "sm",
    content: `
      <div class="ticket">
        <div><div class="ticket-qr" data-big-qr></div></div>
        <div class="ticket-code">${escapeHtml(invite.code)}</div>
        <p class="small muted">${escapeHtml(invite.event.name)} · ${escapeHtml(formatDay(invite.event.date))}</p>
        <p class="tiny muted">Al escanearlo, el cliente entra a Kluby con tu código cargado.</p>
      </div>
      <div class="stack" style="margin-top:14px">
        <button class="btn btn-primary btn-block" data-download>⬇ Descargar QR (PNG)</button>
        ${navigator.share ? '<button class="btn btn-ghost btn-block" data-share>Compartir…</button>' : ""}
      </div>`,
  });
  renderQR($("[data-big-qr]", modal.body), inviteLink(invite.code), 260);
  modal.body.addEventListener("click", async (e) => {
    if (e.target.closest("[data-download]")) {
      try {
        const blob = await qrPng(invite);
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `kluby-invitacion-${invite.code}.png`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      } catch {
        toast("No pudimos generar la imagen. Hacé una captura de pantalla del QR.", "warning");
      }
    }
    if (e.target.closest("[data-share]")) {
      try {
        const blob = await qrPng(invite);
        const file = new File([blob], `kluby-${invite.code}.png`, { type: "image/png" });
        const payload = navigator.canShare?.({ files: [file] }) ? { files: [file], text: shareText(invite) } : { text: shareText(invite), url: inviteLink(invite.code) };
        await navigator.share(payload);
      } catch (error) {
        if (error?.name !== "AbortError") toast("No se pudo compartir desde este dispositivo", "warning");
      }
    }
  });
}

// ═════════════════════════════ Eventos de la interfaz ═════════════════════════════

$("#club-select").addEventListener("change", async (e) => {
  state.club = state.clubs.find((c) => c.id === e.target.value) ?? null;
  remember.set("publi-club", state.club?.id);
  setScope("event");
  await loadEvents();
  loadInvites();
});

$("#event-select").addEventListener("change", (e) => {
  state.event = state.events.find((x) => x.id === e.target.value) ?? null;
  remember.set(`publi-event-${state.club.id}`, state.event?.id);
  $("#generate").disabled = !state.event;
  if (state.scope === "event") loadInvites();
});

$("#scope").addEventListener("click", (e) => {
  const b = e.target.closest("[data-scope]");
  if (!b || b.dataset.scope === state.scope) return;
  if (b.dataset.scope === "event" && !state.event) return toast("Elegí un evento primero", "warning");
  setScope(b.dataset.scope);
  loadInvites();
});

$("#generate").addEventListener("click", (e) =>
  withLoading(e.currentTarget, async () => {
    if (!state.event) return;
    try {
      const { invite } = await api.post(`/api/events/${state.event.id}/publi-invites`);
      toast(`Invitación ${invite.code} creada`, "success");
      setScope("event");
      await loadInvites();
      const created = state.invites.find((i) => i.id === invite.id);
      if (created) openQr(created);
    } catch (error) {
      toastError(error);
    }
  }),
);

$("#invites").addEventListener("click", (e) => {
  const find = (id) => state.invites.find((i) => i.id === id);
  const copy = e.target.closest("[data-copy]");
  if (copy) return copyText(inviteLink(find(copy.dataset.copy).code), "Link copiado");
  const qr = e.target.closest("[data-qr]");
  if (qr) return openQr(find(qr.dataset.qr));
});

$("#invites").addEventListener("change", async (e) => {
  const toggle = e.target.closest("[data-toggle]");
  if (!toggle) return;
  const invite = state.invites.find((i) => i.id === toggle.dataset.toggle);
  toggle.disabled = true;
  try {
    const { invite: updated } = await api.patch(`/api/invites/publi-invites/${invite.id}`, { isActive: toggle.checked });
    invite.isActive = updated.isActive;
    toast(updated.isActive ? "Código activado" : "Código desactivado: ya no se puede canjear", updated.isActive ? "success" : "info");
  } catch (error) {
    toggle.checked = !toggle.checked;
    toastError(error);
  }
  renderInvites();
});

// ═════════════════════════════ Inicio ═════════════════════════════

(async function init() {
  const user = await guardPage(["STAFF", "CLUB_ADMIN", "SUPER_ADMIN"]);
  if (!user) return;
  state.user = user;
  renderUserMenu(user, {
    extraLinks: user.role === "STAFF" ? "" : '<a class="btn btn-ghost btn-sm btn-block" href="panel.html">Volver al panel</a>',
  });
  try {
    state.clubs = (await loadMyClubs()).filter((c) => c.isActive);
    state.club = state.clubs.find((c) => c.id === remember.get("publi-club")) ?? state.clubs[0] ?? null;
    renderClubSelect();
    await loadEvents();
    await loadInvites();
  } catch (error) {
    $("#invites").innerHTML = emptyState("No pudimos cargar el portal", error.message);
  }
})();
