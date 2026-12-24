(function () {
  if (typeof window === "undefined") return;

  window.__deferredPwaPrompt = null;

  window.addEventListener("beforeinstallprompt", function (e) {
    e.preventDefault();
    window.__deferredPwaPrompt = e;
    window.dispatchEvent(new Event("tradepos-pwa-prompt-ready"));
  });

  window.addEventListener("appinstalled", function () {
    window.__deferredPwaPrompt = null;
    window.dispatchEvent(new Event("tradepos-pwa-installed"));
  });

  if ("serviceWorker" in navigator) {
    if (window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1") {
      navigator.serviceWorker.getRegistrations().then(function (registrations) {
        for (var i = 0; i < registrations.length; i++) {
          registrations[i].unregister();
        }
      });
    } else {
      navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(function () {
        // Non-fatal PWA registration fallback
      });
    }
  }
})();
