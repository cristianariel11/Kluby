// Banner global "Sin conexión a internet": ping periódico a /api/health + eventos online/offline.
// Script clásico (no módulo) para que funcione en todas las páginas, incluido el shell de Capacitor.
(function () {
  "use strict";
  var INTERVAL_MS = 15000;
  var TIMEOUT_MS = 6000;
  var meta = document.querySelector('meta[name="kluby-api-base"]');
  var base = ((meta && meta.content) || localStorage.getItem("kluby.apiBase") || "").replace(/\/+$/, "");
  var banner = null;
  var offline = false;

  function ensureBanner() {
    if (banner) return banner;
    banner = document.createElement("div");
    banner.className = "offline-banner";
    banner.setAttribute("role", "status");
    banner.innerHTML = '<span class="offline-dot"></span> Sin conexión a internet · reintentando…';
    document.body.appendChild(banner);
    return banner;
  }

  function setOffline(value) {
    if (value === offline) return;
    offline = value;
    ensureBanner().classList.toggle("is-visible", value);
    document.documentElement.classList.toggle("is-offline", value);
    window.dispatchEvent(new CustomEvent(value ? "kluby:offline" : "kluby:online"));
  }

  function ping() {
    if (navigator.onLine === false) return setOffline(true);
    var controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    var timer = setTimeout(function () {
      if (controller) controller.abort();
    }, TIMEOUT_MS);
    fetch(base + "/api/health", { cache: "no-store", signal: controller ? controller.signal : undefined })
      .then(function () {
        // Cualquier respuesta HTTP (incluso 503) significa que hay red.
        setOffline(false);
      })
      .catch(function () {
        setOffline(true);
      })
      .finally(function () {
        clearTimeout(timer);
      });
  }

  function start() {
    ensureBanner();
    ping();
    setInterval(ping, INTERVAL_MS);
    window.addEventListener("online", ping);
    window.addEventListener("offline", function () {
      setOffline(true);
    });
    document.addEventListener("visibilitychange", function () {
      if (!document.hidden) ping();
    });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();
