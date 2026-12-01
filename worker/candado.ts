/* ============================================================
   CANDADOS
   ------------------------------------------------------------
   Dos puertas privadas:

     /admin  y /api/admin/*   → un usuario por organizador: el secreto
                                ORGANIZADOR_<USUARIO> guarda su contraseña
                                (`npm run organizador -- agregar <usuario>`).
                                La clave compartida ADMIN_USUARIO /
                                ADMIN_PASSWORD sigue valiendo si existe.
     /acceso y /api/acceso/*  → ACCESO_USUARIO / ACCESO_PASSWORD (staff)

   El staff no puede abrir /admin. Cada cambio en la consola queda
   anotado con el usuario que lo hizo (tabla `bitacora`). Sin variables, la puerta queda
   cerrada (falla cerrado). Lo revisa el Worker antes de servir la
   página o contestar la API (run_worker_first en wrangler.jsonc).

   Contra fuerza bruta: cada contraseña equivocada se anota por IP
   (tabla `fallos_candado`). Con MAXIMO_FALLOS en VENTANA_FALLOS, esa
   IP recibe 429 hasta que pase la ventana, aunque luego atine.
   ============================================================ */

import type { Entorno } from "./entorno";

export type Rol = "admin" | "acceso";

export function rolDeRuta(ruta: string): Rol | null {
  if (ruta === "/admin" || ruta.startsWith("/admin/") || ruta.startsWith("/api/admin/")) return "admin";
  if (ruta === "/acceso" || ruta.startsWith("/acceso/") || ruta.startsWith("/api/acceso/")) return "acceso";
  return null;
}

/** Usuario de organizador: minúsculas y números, de 2 a 20. */
export const USUARIO_VALIDO = /^[a-z0-9]{2,20}$/;

/** Nombre del secreto con la contraseña de un organizador. */
export const secretoDeOrganizador = (usuario: string) => `ORGANIZADOR_${usuario.toUpperCase()}`;

/** Quién pasó el candado. */
export type Pase = { rol: Rol; usuario: string };

/** Fallos permitidos por IP y por puerta dentro de la ventana. */
export const MAXIMO_FALLOS = 10;
export const VENTANA_FALLOS = 15 * 60_000;
/** Los fallos viejos se borran pasado un día. */
const VIDA_FALLOS = 24 * 3600_000;

/* La contraseña que corresponde a ese usuario, o null si no existe.
   Organizadores: primero su secreto propio (ORGANIZADOR_<USUARIO>);
   la clave compartida ADMIN_USUARIO/ADMIN_PASSWORD sigue valiendo
   mientras exista, para no dejar a nadie fuera durante el cambio. */
function passwordDe(env: Entorno, rol: Rol, usuario: string): string | null {
  if (rol === "acceso") {
    return env.ACCESO_USUARIO && env.ACCESO_PASSWORD && usuario === env.ACCESO_USUARIO ? env.ACCESO_PASSWORD : null;
  }
  if (USUARIO_VALIDO.test(usuario)) {
    const propia = (env as unknown as Record<string, unknown>)[secretoDeOrganizador(usuario)];
    if (typeof propia === "string" && propia) return propia;
  }
  return env.ADMIN_USUARIO && env.ADMIN_PASSWORD && usuario === env.ADMIN_USUARIO ? env.ADMIN_PASSWORD : null;
}

function hayCuentas(env: Entorno, rol: Rol): boolean {
  if (rol === "acceso") return Boolean(env.ACCESO_USUARIO && env.ACCESO_PASSWORD);
  if (env.ADMIN_USUARIO && env.ADMIN_PASSWORD) return true;
  return Object.keys(env).some((k) => k.startsWith("ORGANIZADOR_"));
}

/** Compara sin cortar en el primer carácter distinto. */
function iguales(a: string, b: string): boolean {
  let diferencia = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    diferencia |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  }
  return diferencia === 0;
}

/** Lo que viene en "Authorization: Basic …", o null si no viene o está mal formado. */
function leerBasic(cabecera: string | null): { usuario: string; password: string } | null {
  if (!cabecera?.startsWith("Basic ")) return null;
  try {
    /* atob da bytes; se decodifican como UTF-8 por si alguien usa acentos. */
    const bytes = Uint8Array.from(atob(cabecera.slice(6)), (c) => c.charCodeAt(0));
    const descifrado = new TextDecoder().decode(bytes);
    const i = descifrado.indexOf(":");
    if (i === -1) return null;
    return { usuario: descifrado.slice(0, i).trim(), password: descifrado.slice(i + 1) };
  } catch {
    return null;
  }
}

/** Revisa usuario y contraseña. No toca la base. */
export function credencialesValidas(env: Entorno, rol: Rol, cabecera: string | null): Pase | null {
  const leido = leerBasic(cabecera);
  if (!leido) return null;
  /* Los organizadores escriben su usuario como quieran: "Carlos" = "carlos". */
  const usuario = rol === "admin" ? leido.usuario.toLowerCase() : leido.usuario;
  const esperada = passwordDe(env, rol, usuario);
  /* Se compara aunque el usuario no exista, para no delatarlo por el tiempo. */
  const ok = iguales(leido.password, esperada ?? "\u0000sin-usuario");
  return esperada !== null && ok ? { rol, usuario } : null;
}

function pedirCredenciales(rol: Rol): Response {
  return new Response("Acceso restringido.", {
    status: 401,
    headers: {
      "WWW-Authenticate": `Basic realm="${rol === "admin" ? "Organizadores" : "Puerta"}", charset="UTF-8"`,
      "Cache-Control": "no-store",
    },
  });
}

function bloqueada(segundos: number): Response {
  return new Response("Demasiados intentos con contraseña equivocada. Espera unos minutos.", {
    status: 429,
    headers: { "Retry-After": String(segundos), "Cache-Control": "no-store" },
  });
}

/** El pase si las credenciales son buenas; si no, la respuesta que hay que devolver. */
export async function revisarCandado(env: Entorno, request: Request, rol: Rol, momento: number): Promise<Pase | Response> {
  if (!hayCuentas(env, rol)) return new Response("Esta sección no está configurada.", { status: 503 });

  const cabecera = request.headers.get("authorization");
  /* Sin credenciales es la primera visita: el navegador muestra la ventanita. */
  if (!cabecera) return pedirCredenciales(rol);

  const origen = request.headers.get("cf-connecting-ip") ?? "desconocido";
  const desde = momento - VENTANA_FALLOS;
  const fila = await env.DB.prepare(
    `SELECT count(*) AS fallos, min(hora) AS primero FROM fallos_candado WHERE origen = ? AND rol = ? AND hora > ?`,
  )
    .bind(origen, rol, desde)
    .first<{ fallos: number; primero: number | null }>();
  if ((fila?.fallos ?? 0) >= MAXIMO_FALLOS) {
    const libre = (fila?.primero ?? momento) + VENTANA_FALLOS;
    return bloqueada(Math.max(1, Math.ceil((libre - momento) / 1000)));
  }

  const pase = credencialesValidas(env, rol, cabecera);
  if (pase) return pase;

  await env.DB.batch([
    env.DB.prepare(`INSERT INTO fallos_candado (origen, rol, hora) VALUES (?, ?, ?)`).bind(origen, rol, momento),
    env.DB.prepare(`DELETE FROM fallos_candado WHERE hora < ?`).bind(momento - VIDA_FALLOS),
  ]);
  return pedirCredenciales(rol);
}
