/* ============================================================
   CAPTCHA (CLOUDFLARE TURNSTILE)
   ------------------------------------------------------------
   Solo se muestra si el Worker tiene las llaves de Turnstile
   (worker/captcha.ts). Carga el script de Cloudflare una sola vez
   y avisa el token con `onToken`; un token sirve una sola vez, así
   que después de cada intento de compra se pide uno nuevo con
   `reinicio`.
   ============================================================ */

import { useEffect, useRef } from "react";

type Turnstile = {
  render(el: HTMLElement, opciones: Record<string, unknown>): string;
  reset(id: string): void;
  remove(id: string): void;
};

declare global {
  interface Window {
    turnstile?: Turnstile;
  }
}

const SCRIPT = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
let carga: Promise<Turnstile> | null = null;

function cargarTurnstile(): Promise<Turnstile> {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  carga ??= new Promise((resolver, rechazar) => {
    const s = document.createElement("script");
    s.src = SCRIPT;
    s.async = true;
    s.onload = () => (window.turnstile ? resolver(window.turnstile) : rechazar(new Error("sin turnstile")));
    s.onerror = () => {
      carga = null;
      rechazar(new Error("no cargó turnstile"));
    };
    document.head.appendChild(s);
  });
  return carga;
}

export default function Captcha({
  sitio,
  onToken,
  reinicio,
}: {
  sitio: string;
  onToken: (token: string) => void;
  /** Cambiar este número pide un token nuevo. */
  reinicio: number;
}) {
  const caja = useRef<HTMLDivElement>(null);
  const widget = useRef<string | null>(null);
  const avisar = useRef(onToken);
  avisar.current = onToken;

  useEffect(() => {
    let vivo = true;
    cargarTurnstile()
      .then((t) => {
        if (!vivo || !caja.current || widget.current) return;
        widget.current = t.render(caja.current, {
          sitekey: sitio,
          language: "es",
          callback: (token: string) => avisar.current(token),
          "expired-callback": () => avisar.current(""),
          "error-callback": () => avisar.current(""),
        });
      })
      .catch(() => avisar.current(""));
    return () => {
      vivo = false;
      if (widget.current) window.turnstile?.remove(widget.current);
      widget.current = null;
    };
  }, [sitio]);

  useEffect(() => {
    if (reinicio > 0 && widget.current) {
      avisar.current("");
      window.turnstile?.reset(widget.current);
    }
  }, [reinicio]);

  return <div ref={caja} className="captcha" />;
}
