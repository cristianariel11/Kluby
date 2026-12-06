// Comportamiento común de las páginas públicas: botón de sesión en el header y año del footer.
import { getUser, roleHome } from "./kluby-api.js";
import { escapeHtml } from "./kluby-ui.js";

export function initSiteHeader() {
  const slot = document.querySelector("[data-session-slot]");
  const user = getUser();
  if (slot) {
    slot.innerHTML = user
      ? `<a class="btn btn-primary btn-sm" href="${roleHome(user.role)}">Hola, ${escapeHtml(user.fullName.split(" ")[0])}</a>`
      : `<a class="btn btn-ghost btn-sm" href="login.html">Ingresar</a>`;
  }
  document.querySelectorAll("[data-year]").forEach((el) => (el.textContent = String(new Date().getFullYear())));
}
