"use client";

import { useState, useEffect, useCallback } from "react";

interface BeforeInstallPromptEvent extends Event {
  readonly platforms: string[];
  readonly userChoice: Promise<{
    outcome: "accepted" | "dismissed";
    platform: string;
  }>;
  prompt(): Promise<void>;
}

declare global {
  interface Window {
    __deferredPwaPrompt?: BeforeInstallPromptEvent | null;
  }
}

export type PwaInstallResult = "accepted" | "dismissed" | "ios" | "manual" | "installed";

export function usePwaInstall() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(() =>
    typeof window !== "undefined" ? window.__deferredPwaPrompt || null : null
  );
  const [isStandalone, setIsStandalone] = useState<boolean>(() => {
    if (typeof window === "undefined") return false;
    const nav = window.navigator as Navigator & { standalone?: boolean };
    return (
      window.matchMedia("(display-mode: standalone)").matches ||
      nav.standalone === true
    );
  });
  const [isIos] = useState<boolean>(() => {
    if (typeof window === "undefined") return false;
    const ua = window.navigator.userAgent || "";
    const win = window as Window & { MSStream?: unknown };
    return /iPad|iPhone|iPod/.test(ua) && !win.MSStream;
  });
  const [isInstalling, setIsInstalling] = useState<boolean>(false);

  useEffect(() => {
    if (typeof window === "undefined") return;

    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      const promptEvent = e as BeforeInstallPromptEvent;
      window.__deferredPwaPrompt = promptEvent;
      setDeferredPrompt(promptEvent);
    };

    const handleCustomReady = () => {
      if (window.__deferredPwaPrompt) {
        setDeferredPrompt(window.__deferredPwaPrompt);
      }
    };

    const handleAppInstalled = () => {
      window.__deferredPwaPrompt = null;
      setDeferredPrompt(null);
      setIsStandalone(true);
    };

    window.addEventListener("beforeinstallprompt", handleBeforeInstallPrompt);
    window.addEventListener("tradepos-pwa-prompt-ready", handleCustomReady);
    window.addEventListener("appinstalled", handleAppInstalled);
    window.addEventListener("tradepos-pwa-installed", handleAppInstalled);

    return () => {
      window.removeEventListener("beforeinstallprompt", handleBeforeInstallPrompt);
      window.removeEventListener("tradepos-pwa-prompt-ready", handleCustomReady);
      window.removeEventListener("appinstalled", handleAppInstalled);
      window.removeEventListener("tradepos-pwa-installed", handleAppInstalled);
    };
  }, []);

  const triggerInstall = useCallback(async (): Promise<PwaInstallResult> => {
    if (isStandalone) return "installed";

    const activePrompt = deferredPrompt || (typeof window !== "undefined" ? window.__deferredPwaPrompt : null);

    if (activePrompt) {
      setIsInstalling(true);
      try {
        await activePrompt.prompt();
        const choice = await activePrompt.userChoice;
        window.__deferredPwaPrompt = null;
        setDeferredPrompt(null);
        if (choice?.outcome === "accepted") {
          setIsStandalone(true);
          return "accepted";
        }
        return "dismissed";
      } catch {
        return isIos ? "ios" : "manual";
      } finally {
        setIsInstalling(false);
      }
    }

    return isIos ? "ios" : "manual";
  }, [deferredPrompt, isStandalone, isIos]);

  return {
    canDirectInstall: !!deferredPrompt,
    isStandalone,
    isIos,
    isInstalling,
    triggerInstall,
  };
}
