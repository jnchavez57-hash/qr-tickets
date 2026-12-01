/* Lo que Cloudflare le pasa al Worker. Los secretos se cargan con
   `wrangler secret put <NOMBRE>`; en local salen de .dev.vars. */
export type Entorno = {
  DB: D1Database;
  ASSETS: Fetcher;
  BOLETOS_LLAVE_PRIVADA?: string;
  BOLETOS_LLAVE_PUBLICA?: string;
  ADMIN_USUARIO?: string;
  ADMIN_PASSWORD?: string;
  ACCESO_USUARIO?: string;
  ACCESO_PASSWORD?: string;
  /** Captcha opcional (Cloudflare Turnstile): llave pública y secreta. */
  TURNSTILE_SITIO?: string;
  TURNSTILE_SECRETO?: string;
  /** Solo en local (.dev.vars): fingir la hora para ensayar la puerta. */
  RELOJ_SIMULADO?: string;
};

/** La hora "de ahora" en milisegundos. El reloj simulado solo vale
    cuando la petición llega a localhost: en workers.dev se ignora. */
export function ahora(env: Entorno, request: Request): number {
  const host = new URL(request.url).hostname;
  if (env.RELOJ_SIMULADO && (host === "localhost" || host === "127.0.0.1")) {
    const t = Date.parse(env.RELOJ_SIMULADO);
    if (!Number.isNaN(t)) return t;
  }
  return Date.now();
}

export function json(datos: unknown, estado = 200): Response {
  return new Response(JSON.stringify(datos), {
    status: estado,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });
}

/** Lo que el cliente manda en el cuerpo, o null si no es JSON. */
export async function cuerpo<T>(request: Request): Promise<T | null> {
  try {
    return (await request.json()) as T;
  } catch {
    return null;
  }
}

export const texto = (v: unknown, max = 200): string => String(v ?? "").trim().slice(0, max);

/** Signos ? para una lista IN (...). */
export const signos = (n: number): string => Array.from({ length: n }, () => "?").join(", ");
