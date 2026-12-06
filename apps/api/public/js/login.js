// Login, registro (cliente / dueño), recuperación de clave, invitaciones y acceso rápido demo.
import { api, ApiError, clearSession, getUser, roleHome, setSession } from "./kluby-api.js";
import { $, $$, escapeHtml, openModal, toast, withLoading } from "./kluby-ui.js";

const INVITE_KEY = "kluby.pendingInvite";
const params = new URLSearchParams(location.search);
let ownerPlan = params.get("plan") === "PREMIUM" ? "PREMIUM" : "BASIC";

const DEMO_ACCOUNTS = [
  ["anfitrion@kluby.com", "Cliente Anfitrión", "1.500 pts en Kora"],
  ["invitado1@kluby.com", "Invitado 1", "Cliente"],
  ["invitado2@kluby.com", "Invitado 2", "Cliente"],
  ["duenokluby1@kluby.com", "Dueño Kora", "Panel Premium"],
  ["puerta@kluby.com", "Puerta", "Check-in QR"],
  ["publi@kluby.com", "Publi", "RRPP / Staff"],
  ["admin@kluby.com", "Super Admin", "Toda la plataforma"],
];

// ───────────── Avisos ─────────────

function notice(html, tone = "info") {
  $("#notices").insertAdjacentHTML("beforeend", `<div class="alert alert-${tone}">${html}</div>`);
}

function clearNotices() {
  $("#notices").innerHTML = "";
}

// ───────────── Tabs ─────────────

function showTab(name) {
  $$(".tabs button").forEach((b) => b.classList.toggle("is-active", b.dataset.tab === name));
  $$("[data-panel]").forEach((p) => (p.hidden = p.dataset.panel !== name));
  const url = new URL(location.href);
  url.searchParams.set("tab", name);
  history.replaceState(null, "", url);
}

$$(".tabs button").forEach((b) => b.addEventListener("click", () => showTab(b.dataset.tab)));

// ───────────── Plan del dueño ─────────────

function renderPlan() {
  $$(".plan-option").forEach((b) => b.classList.toggle("is-active", b.dataset.plan === ownerPlan));
  $("#plan-banner").innerHTML =
    ownerPlan === "PREMIUM"
      ? "Elegiste <strong>Plan Premium</strong>: $29.900/mes, 2% de comisión, estadísticas BI y comparativa entre eventos."
      : "Elegiste <strong>Plan Básico</strong>: $0/mes y 4% de comisión por venta. Podés pasar a Premium cuando quieras.";
}

$$(".plan-option").forEach((b) =>
  b.addEventListener("click", () => {
    ownerPlan = b.dataset.plan;
    renderPlan();
  }),
);

// ───────────── Validación ─────────────

function fieldError(form, name, message) {
  const input = form.elements[name];
  const field = input?.closest(".field");
  if (!field) return;
  field.classList.add("has-error");
  field.insertAdjacentHTML("beforeend", `<small class="field-error">${escapeHtml(message)}</small>`);
}

function resetErrors(form) {
  $$(".field-error", form).forEach((e) => e.remove());
  $$(".has-error", form).forEach((e) => e.classList.remove("has-error"));
}

function validateRegister(form) {
  const v = Object.fromEntries(new FormData(form));
  const errors = {};
  if ((v.fullName ?? "").trim().length < 2) errors.fullName = "Ingresá tu nombre completo";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test((v.email ?? "").trim())) errors.email = "El email no es válido";
  if ((v.phone ?? "").replace(/\D/g, "").length < 6) errors.phone = "Ingresá un teléfono válido";
  if ((v.password ?? "").length < 8) errors.password = "La contraseña necesita al menos 8 caracteres";
  if (v.password !== v.password2) errors.password2 = "Las contraseñas no coinciden";
  for (const [name, msg] of Object.entries(errors)) fieldError(form, name, msg);
  return Object.keys(errors).length === 0 ? v : null;
}

function showServerErrors(form, error) {
  const issues = error instanceof ApiError ? error.body?.issues : null;
  if (issues?.length) {
    for (const issue of issues) fieldError(form, issue.path, issue.message);
  }
  toast(error.message || "No pudimos completar la operación", "error");
}

// ───────────── Post-login ─────────────

function safeNext() {
  const next = params.get("next");
  if (!next || /^[a-z]+:|^\/\//i.test(next) || next.startsWith("login.html")) return null;
  return next;
}

/** Canjea la invitación guardada. Prueba el tipo según el prefijo y, si no existe, el otro. */
async function redeemPendingInvite() {
  const code = localStorage.getItem(INVITE_KEY);
  if (!code) return null;
  const order = code.toUpperCase().startsWith("VIP-") ? ["event", "team"] : ["team", "event"];
  let lastError = null;
  for (const kind of order) {
    try {
      if (kind === "event") {
        const res = await api.post("/api/invites/redeem-event", { code });
        localStorage.removeItem(INVITE_KEY);
        toast(`¡Invitación canjeada! Estás en la lista de ${res.event.name}.`, "success", 6000);
        return { kind, res };
      }
      const res = await api.post("/api/invites/join-team", { code });
      localStorage.removeItem(INVITE_KEY);
      toast(`¡Te sumaste al equipo de ${res.club.name} como ${res.role === "PUERTA" ? "Puerta" : "Staff"}!`, "success", 6000);
      return { kind, res };
    } catch (error) {
      lastError = error;
      if (error.status !== 404) break; // el código existe pero no se pudo usar: no probar el otro tipo
    }
  }
  localStorage.removeItem(INVITE_KEY);
  toast(`No pudimos canjear la invitación ${code}: ${lastError?.message ?? "código inválido"}`, "error", 7000);
  return null;
}

async function afterAuth(token, user) {
  setSession(token, user);
  const redeemed = await redeemPendingInvite();
  let role = user.role;
  if (redeemed?.kind === "team") {
    const me = await api.get("/api/users/me");
    setSession(null, me.user);
    role = me.user.role;
  }
  const target = safeNext() && role === "CLIENT" ? safeNext() : roleHome(role);
  // Pequeña pausa para que se lea el toast del canje.
  setTimeout(() => (location.href = target), redeemed ? 1200 : 0);
}

async function doLogin(email, password, button) {
  return withLoading(button, async () => {
    try {
      const { token, user } = await api.post("/api/users/login", { email, password }, { auth: false });
      await afterAuth(token, user);
    } catch (error) {
      toast(error.message, "error");
    }
  });
}

// ───────────── Formularios ─────────────

$("#form-login").addEventListener("submit", (e) => {
  e.preventDefault();
  const form = e.currentTarget;
  resetErrors(form);
  const email = form.elements.email.value.trim();
  const password = form.elements.password.value;
  if (!email) return fieldError(form, "email", "Ingresá tu email");
  if (!password) return fieldError(form, "password", "Ingresá tu contraseña");
  doLogin(email, password, form.querySelector("[type=submit]"));
});

async function submitRegister(form, accountType) {
  resetErrors(form);
  const v = validateRegister(form);
  if (!v) return;
  await withLoading(form.querySelector("[type=submit]"), async () => {
    try {
      const body = { fullName: v.fullName.trim(), email: v.email.trim(), phone: v.phone.trim(), password: v.password, accountType };
      if (accountType === "CLUB_ADMIN") body.signupClubPlan = ownerPlan;
      const { token, user } = await api.post("/api/users/register", body, { auth: false });
      toast("¡Cuenta creada!", "success");
      await afterAuth(token, user);
    } catch (error) {
      showServerErrors(form, error);
    }
  });
}

$("#form-register-client").addEventListener("submit", (e) => {
  e.preventDefault();
  submitRegister(e.currentTarget, "CLIENT");
});

$("#form-register-owner").addEventListener("submit", (e) => {
  e.preventDefault();
  submitRegister(e.currentTarget, "CLUB_ADMIN");
});

// ───────────── Recuperar contraseña ─────────────

function openResetFlow(prefilledToken = "") {
  const modal = openModal({
    title: "Recuperar contraseña",
    content: `
      <form id="forgot-step" ${prefilledToken ? "hidden" : ""}>
        <p class="muted">Te enviamos un enlace para elegir una nueva contraseña.</p>
        <label class="field"><span>Email de tu cuenta</span><input name="email" type="email" required autocomplete="email" /></label>
        <button class="btn btn-primary btn-block" type="submit">Enviar instrucciones</button>
      </form>
      <form id="reset-step" ${prefilledToken ? "" : "hidden"}>
        <div id="reset-info"></div>
        <label class="field"><span>Código de recuperación</span><textarea name="token" rows="2" required>${escapeHtml(prefilledToken)}</textarea></label>
        <label class="field"><span>Nueva contraseña</span><input name="password" type="password" minlength="8" required autocomplete="new-password" /></label>
        <label class="field"><span>Repetila</span><input name="password2" type="password" required autocomplete="new-password" /></label>
        <button class="btn btn-gold btn-block" type="submit">Guardar nueva contraseña</button>
      </form>`,
  });
  const forgot = $("#forgot-step", modal.body);
  const reset = $("#reset-step", modal.body);

  forgot.addEventListener("submit", async (e) => {
    e.preventDefault();
    const email = forgot.elements.email.value.trim();
    await withLoading(forgot.querySelector("button"), async () => {
      try {
        const res = await api.post("/api/users/forgot-password", { email }, { auth: false });
        forgot.hidden = true;
        reset.hidden = false;
        if (res.resetToken) {
          reset.elements.token.value = res.resetToken;
          $("#reset-info", modal.body).innerHTML =
            '<div class="alert alert-warning" style="margin-bottom:12px">Modo demo sin servidor de email: el código se muestra acá. Elegí tu nueva contraseña.</div>';
        } else {
          $("#reset-info", modal.body).innerHTML = `<div class="alert alert-info" style="margin-bottom:12px">${escapeHtml(res.message)} Pegá el código del email o usá el enlace.</div>`;
        }
      } catch (error) {
        toast(error.message, "error");
      }
    });
  });

  reset.addEventListener("submit", async (e) => {
    e.preventDefault();
    const token = reset.elements.token.value.trim();
    const password = reset.elements.password.value;
    if (password.length < 8) return toast("La contraseña necesita al menos 8 caracteres", "error");
    if (password !== reset.elements.password2.value) return toast("Las contraseñas no coinciden", "error");
    await withLoading(reset.querySelector("button"), async () => {
      try {
        const res = await api.post("/api/users/reset-password", { token, password }, { auth: false });
        toast("Contraseña actualizada", "success");
        modal.close();
        await afterAuth(res.token, res.user);
      } catch (error) {
        toast(error.message, "error");
      }
    });
  });
}

$("#forgot-link").addEventListener("click", (e) => {
  e.preventDefault();
  openResetFlow();
});

// ───────────── Invitaciones ─────────────

function storeInvite(code) {
  const clean = code.trim().toUpperCase();
  if (!clean) return;
  localStorage.setItem(INVITE_KEY, clean);
  clearNotices();
  renderInviteNotice();
}

function renderInviteNotice() {
  const code = localStorage.getItem(INVITE_KEY);
  if (!code) return;
  const kind = code.startsWith("VIP-") ? "una invitación a un evento" : "una invitación para sumarte a un equipo";
  notice(`Tenés ${kind}: <strong>${escapeHtml(code)}</strong>. Ingresá o creá tu cuenta y la canjeamos automáticamente.`, "info");
}

$("#invite-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const code = e.currentTarget.elements.code.value;
  if (!code.trim()) return;
  storeInvite(code);
  e.currentTarget.reset();
  if (getUser()) {
    const redeemed = await redeemPendingInvite();
    if (redeemed?.kind === "team") {
      const me = await api.get("/api/users/me");
      setSession(null, me.user);
      setTimeout(() => (location.href = roleHome(me.user.role)), 1200);
    }
  } else {
    toast("Código guardado. Ingresá para canjearlo.", "success");
  }
});

// ───────────── Demo ─────────────

$("#demo-grid").innerHTML = DEMO_ACCOUNTS.map(
  ([email, label, hint]) => `<button class="demo-btn" data-email="${email}"><strong>${label}</strong><span>${hint}</span></button>`,
).join("");

$("#demo-grid").addEventListener("click", (e) => {
  const btn = e.target.closest(".demo-btn");
  if (!btn) return;
  clearSession();
  doLogin(btn.dataset.email, "password123", btn);
});

// ───────────── Inicio ─────────────

(async function init() {
  renderPlan();
  const invite = params.get("invitacion");
  if (invite) storeInvite(invite);
  else renderInviteNotice();

  if (params.get("motivo") === "sesion") notice("Tu sesión expiró. Volvé a ingresar.", "warning");

  const tab = params.get("tab");
  if (["login", "register-client", "register-owner"].includes(tab)) showTab(tab);
  else if (params.get("plan")) showTab("register-owner");

  const resetToken = params.get("reset");
  if (resetToken) openResetFlow(resetToken);

  const user = getUser();
  if (user && !resetToken) {
    notice(
      `Ya iniciaste sesión como <strong>${escapeHtml(user.fullName)}</strong>.
       <div class="row" style="margin-top:8px">
         <a class="btn btn-primary btn-sm" href="${roleHome(user.role)}">Continuar</a>
         <button class="btn btn-ghost btn-sm" id="switch-account">Usar otra cuenta</button>
       </div>`,
      "success",
    );
    $("#switch-account")?.addEventListener("click", () => {
      clearSession();
      location.reload();
    });
    if (invite) {
      const redeemed = await redeemPendingInvite();
      if (redeemed?.kind === "team") {
        const me = await api.get("/api/users/me");
        setSession(null, me.user);
        setTimeout(() => (location.href = roleHome(me.user.role)), 1200);
      }
    }
  }
})();
