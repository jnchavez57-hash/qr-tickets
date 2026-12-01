/* ============================================================
   SEGURIDAD DE LAS PETICIONES
   ------------------------------------------------------------
   1. Mismo sitio (contra CSRF). La consola y la puerta usan
      contraseña "Basic": el navegador la manda sola en cualquier
      petición a este dominio, aunque la dispare otra página. Por
      eso todo lo que cambia datos (POST) debe:
        - traer Content-Type: application/json. Un formulario de
          otro sitio no puede mandarlo sin una consulta previa
          (preflight) de CORS, y este Worker no autoriza a nadie.
        - si el navegador dice de dónde viene (Origin o
          Sec-Fetch-Site), venir de este mismo sitio.
   2. Cabeceras de seguridad para las páginas y la API.
   ============================================================ */

const METODOS_SEGUROS = new Set(["GET", "HEAD", "OPTIONS"]);

/** null si la petición puede seguir; si no, la respuesta 403. */
export function revisarMismoSitio(request: Request, url: URL): Response | null {
  if (METODOS_SEGUROS.has(request.method)) return null;

  const tipo = (request.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  if (tipo !== "application/json") return rechazo("Se esperaba JSON.");

  const origen = request.headers.get("origin");
  if (origen !== null && origen !== url.origin) return rechazo("Origen no permitido.");

  /* Navegadores modernos: same-origin cuando la pide nuestra propia página. */
  const sitio = request.headers.get("sec-fetch-site");
  if (sitio !== null && sitio !== "same-origin") return rechazo("Origen no permitido.");

  return null;
}

function rechazo(mensaje: string): Response {
  return new Response(JSON.stringify({ error: "prohibido", mensaje }), {
    status: 403,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });
}

/* Content-Security-Policy de las páginas. Solo se carga código de
   este mismo sitio; las fuentes vienen de Google Fonts y el captcha
   (opcional) de Cloudflare Turnstile. `style-src 'unsafe-inline'`
   es para los atributos style de React; no permite scripts. */
export const POLITICA_CONTENIDO = [
  "default-src 'self'",
  "script-src 'self' https://challenges.cloudflare.com",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com",
  "img-src 'self' data: blob:",
  "connect-src 'self'",
  "frame-src https://challenges.cloudflare.com",
  "worker-src 'self'",
  "manifest-src 'self'",
  "media-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

const CABECERAS: Record<string, string> = {
  "Content-Security-Policy": POLITICA_CONTENIDO,
  "X-Frame-Options": "DENY",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "Permissions-Policy": "camera=(self), microphone=(), geolocation=()",
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
  "Cross-Origin-Opener-Policy": "same-origin",
};

/** Copia la respuesta con las cabeceras de seguridad. */
export function conCabeceras(respuesta: Response): Response {
  const copia = new Response(respuesta.body, respuesta);
  for (const [nombre, valor] of Object.entries(CABECERAS)) copia.headers.set(nombre, valor);
  return copia;
}
