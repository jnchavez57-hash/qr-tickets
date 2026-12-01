/* ============================================================
   CAPTCHA (CLOUDFLARE TURNSTILE) — OPCIONAL
   ------------------------------------------------------------
   Frena a los robots que llenan el formulario para apartar todo
   el cupo. Se activa al cargar dos valores:
     TURNSTILE_SITIO    llave pública del widget (va al navegador)
     TURNSTILE_SECRETO  llave secreta (solo en el Worker)
   Sin ellos la venta funciona igual que antes, con el tope de
   ritmo y el límite por teléfono como única defensa.

   Si está activo y la verificación falla o Cloudflare no
   contesta, la compra no pasa (falla cerrado).
   ============================================================ */

import type { Entorno } from "./entorno";

const VERIFICAR = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

/** La llave pública si el captcha está activo (las dos llaves cargadas), o null. */
export function sitioCaptcha(env: Entorno): string | null {
  return env.TURNSTILE_SITIO && env.TURNSTILE_SECRETO ? env.TURNSTILE_SITIO : null;
}

/** true si el captcha está apagado o si el token es válido. */
export async function verificarCaptcha(env: Entorno, token: string, ip: string): Promise<boolean> {
  if (!sitioCaptcha(env)) return true;
  if (!token || token.length > 2048) return false;
  try {
    const cuerpo = new FormData();
    cuerpo.append("secret", env.TURNSTILE_SECRETO!);
    cuerpo.append("response", token);
    if (ip !== "desconocido") cuerpo.append("remoteip", ip);
    const res = await fetch(VERIFICAR, { method: "POST", body: cuerpo, signal: AbortSignal.timeout(5_000) });
    if (!res.ok) return false;
    const r = (await res.json()) as { success?: boolean };
    return r.success === true;
  } catch (error) {
    console.error("[captcha] no se pudo verificar:", error);
    return false;
  }
}
