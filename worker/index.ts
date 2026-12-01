/* ============================================================
   WORKER: LA API Y LOS CANDADOS
   ------------------------------------------------------------
   Las páginas son archivos estáticos (Vite, carpeta src/). Este
   Worker solo corre para /api/* y para /admin y /acceso, que
   pasan primero por su candado (run_worker_first en
   wrangler.jsonc). Todo lo demás lo sirve Cloudflare directo.

   Rutas:
     GET  /api/tipos                    público
     POST /api/comprar                  público
     GET  /api/compra/:llave            público, con la llave
     POST /api/acceso/entrada           staff
     POST /api/acceso/sincronizar       staff
     GET  /api/acceso/lista?desde=      staff
     GET  /api/acceso/llave             staff (llave pública de firma)
     GET  /api/admin/panel?q=&estado=   organizadores
     POST /api/admin/pagar | cancelar | tipo | importar
     GET  /api/admin/exportar           organizadores (CSV)
   ============================================================ */

import type { EntradaPendiente, EstadoCompra, SolicitudCompra } from "../compartido/api";
import { MAXIMO_POR_COMPRA } from "../compartido/evento";
import { listaAcceso, MAXIMO_LOTE, registrarEntrada, sincronizar } from "./acceso";
import { actualizarTipo, exportarCSV, importarStarTickets, leerBitacora, leerChoques, resumen } from "./admin";
import { revisarCandado, rolDeRuta, type Pase } from "./candado";
import { ahora, cuerpo, json, texto, type Entorno } from "./entorno";
import { hayLlaves } from "./firma";
import { conCabeceras, revisarMismoSitio } from "./seguridad";
import { sitioCaptcha, verificarCaptcha } from "./captcha";
import { buscarCompras, cancelarCompra, compraPublica, marcarPagada, registrarCompra, tiposPublicos } from "./ventas";

const ESTADOS: (EstadoCompra | "todas")[] = ["pendiente", "pagada", "cancelada", "todas"];

async function api(env: Entorno, request: Request, ruta: string, url: URL, pase: Pase | null): Promise<Response> {
  /* Solo las rutas /api/admin/* llegan aquí con pase de organizador. */
  const quien = pase?.usuario ?? "?";
  const momento = ahora(env, request);
  const metodo = request.method;

  /* ---------- público ---------- */
  if (ruta === "/api/tipos" && metodo === "GET") {
    if (!(await hayLlaves(env))) return json({ abierta: false, tipos: [] });
    return json({ abierta: true, tipos: await tiposPublicos(env, momento), captcha: sitioCaptcha(env) });
  }

  if (ruta === "/api/comprar" && metodo === "POST") {
    if (!(await hayLlaves(env))) return json({ ok: false, mensaje: "La venta en línea todavía no abre." });
    const c = await cuerpo<Partial<SolicitudCompra>>(request);
    if (!c || typeof c !== "object") return json({ ok: false, mensaje: "Solicitud inválida." }, 400);
    /* Trampa para robots: se contesta igual que un éxito vacío. */
    if (texto(c.sitioWeb)) return json({ ok: false, mensaje: "Gracias." });
    const origen = request.headers.get("cf-connecting-ip") ?? "desconocido";
    if (!(await verificarCaptcha(env, texto(c.captcha, 2048), origen))) {
      return json({ ok: false, mensaje: "No pudimos confirmar que eres una persona. Vuelve a marcar la casilla e intenta de nuevo." });
    }
    const asistentes = (Array.isArray(c.asistentes) ? c.asistentes : [])
      .slice(0, MAXIMO_POR_COMPRA + 1)
      .map((a) => ({ tipo: texto(a?.tipo, 40), nombre: texto(a?.nombre, 100) }));
    return json(
      await registrarCompra(
        env,
        { nombre: texto(c.nombre, 100), telefono: texto(c.telefono, 30), correo: texto(c.correo, 140).toLowerCase(), asistentes },
        origen,
        momento,
      ),
    );
  }

  const compra = ruta.match(/^\/api\/compra\/([A-Za-z0-9_-]{20,40})$/);
  if (compra && metodo === "GET") {
    const c = await compraPublica(env, compra[1]);
    return c ? json(c) : json({ error: "no-existe" }, 404);
  }

  /* ---------- staff de la puerta ---------- */
  if (ruta === "/api/acceso/llave" && metodo === "GET") {
    return json({ llavePublica: env.BOLETOS_LLAVE_PUBLICA ?? "" });
  }

  if (ruta === "/api/acceso/entrada" && metodo === "POST") {
    const c = await cuerpo<{ codigo?: unknown; folio?: unknown; puerta?: unknown }>(request);
    const codigo = typeof c?.codigo === "string" ? c.codigo.slice(0, 300) : undefined;
    const folio = typeof c?.folio === "string" ? c.folio.slice(0, 20) : undefined;
    if (!codigo && !folio) return json({ error: "vacio" }, 400);
    return json(await registrarEntrada(env, { codigo, folio, puerta: texto(c?.puerta, 60) }, momento));
  }

  if (ruta === "/api/acceso/sincronizar" && metodo === "POST") {
    const c = await cuerpo<{ entradas?: unknown }>(request);
    if (!Array.isArray(c?.entradas)) return json({ error: "vacio" }, 400);
    const entradas: EntradaPendiente[] = c.entradas.slice(0, MAXIMO_LOTE).flatMap((e: unknown) => {
      const x = e as Record<string, unknown>;
      const codigo = typeof x.codigo === "string" ? x.codigo.slice(0, 300) : undefined;
      const folio = typeof x.folio === "string" ? x.folio.slice(0, 20) : undefined;
      if (!codigo && !folio) return [];
      return [{ codigo, folio, puerta: texto(x.puerta, 60), hora: Number(x.hora) }];
    });
    return json({ resultados: await sincronizar(env, entradas, momento) });
  }

  if (ruta === "/api/acceso/lista" && metodo === "GET") {
    return json(await listaAcceso(env, Number(url.searchParams.get("desde")) || 0, momento));
  }

  /* ---------- organizadores ---------- */
  if (ruta === "/api/admin/panel" && metodo === "GET") {
    const q = (url.searchParams.get("q") ?? "").slice(0, 80);
    const pedido = url.searchParams.get("estado") ?? "pendiente";
    const estado = (ESTADOS as string[]).includes(pedido) ? (pedido as EstadoCompra | "todas") : "pendiente";
    const [filas, compras, choques, bitacora] = await Promise.all([
      resumen(env, momento),
      buscarCompras(env, q, estado),
      leerChoques(env),
      leerBitacora(env),
    ]);
    return json({ resumen: filas, compras, choques, bitacora, usuario: quien, ahora: momento });
  }

  if (ruta === "/api/admin/pagar" && metodo === "POST") {
    const c = await cuerpo<Record<string, unknown>>(request);
    return json(await marcarPagada(env, texto(c?.compra, 40), texto(c?.metodo, 40), texto(c?.referencia, 120), momento, quien));
  }

  if (ruta === "/api/admin/cancelar" && metodo === "POST") {
    const c = await cuerpo<Record<string, unknown>>(request);
    return json(await cancelarCompra(env, texto(c?.compra, 40), momento, quien));
  }

  if (ruta === "/api/admin/tipo" && metodo === "POST") {
    const c = await cuerpo<Record<string, unknown>>(request);
    const cupo = c?.cupo === null || c?.cupo === "" || c?.cupo === undefined ? null : Number(c.cupo);
    return json(
      await actualizarTipo(env, texto(c?.id, 40), {
        precio: Number(c?.precio),
        cargo: Number(c?.cargo ?? 0),
        cupo,
        aLaVenta: c?.aLaVenta === true,
        entraDesde: Number(c?.entraDesde),
        cierra: Number(c?.cierra),
      }, momento, quien),
    );
  }

  if (ruta === "/api/admin/importar" && metodo === "POST") {
    const c = await cuerpo<{ texto?: unknown; confirmar?: unknown; desde?: unknown }>(request);
    const contenido = typeof c?.texto === "string" ? c.texto : "";
    if (!contenido) return json({ ok: false, mensaje: "Elige el archivo CSV.", columnas: [], renglones: 0, compras: 0, porTipo: {}, errores: [] });
    if (contenido.length > 5_000_000) return json({ ok: false, mensaje: "El archivo pesa más de 5 MB.", columnas: [], renglones: 0, compras: 0, porTipo: {}, errores: [] });
    return json(await importarStarTickets(env, contenido, c?.confirmar === true, Math.max(0, Number(c?.desde) || 0), momento, quien));
  }

  if (ruta === "/api/admin/exportar" && metodo === "GET") {
    const csv = await exportarCSV(env);
    const fecha = new Date(momento).toISOString().slice(0, 16).replace(/[:T]/g, "-");
    return new Response(csv, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="boletos-${fecha}.csv"`,
        "Cache-Control": "no-store",
      },
    });
  }

  return json({ error: "no-existe" }, 404);
}

async function atender(request: Request, env: Entorno): Promise<Response> {
  const url = new URL(request.url);
  const ruta = url.pathname;
  const esApi = ruta.startsWith("/api/");

  /* Antes que nada: lo que cambia datos solo puede venir de este sitio
     (contra CSRF). Va antes del candado para que una página ajena ni
     siquiera cuente como intento de contraseña. */
  if (esApi) {
    const rechazo = revisarMismoSitio(request, url);
    if (rechazo) return rechazo;
  }

  try {
    const rol = rolDeRuta(ruta);
    let pase: Pase | null = null;
    if (rol) {
      const r = await revisarCandado(env, request, rol, ahora(env, request));
      if (r instanceof Response) return r;
      pase = r;
    }

    if (esApi) return await api(env, request, ruta, url, pase);

    /* /admin y /acceso ya pasaron el candado: se sirve la página. */
    const pagina = await env.ASSETS.fetch(request);
    const respuesta = new Response(pagina.body, pagina);
    respuesta.headers.set("Cache-Control", "no-store");
    return respuesta;
  } catch (error) {
    console.error("[worker] error en", ruta, error);
    /* 503: el escáner lo toma como "sin señal" y decide con su lista. */
    return esApi ? json({ error: "servidor" }, 503) : new Response("Servicio no disponible.", { status: 503 });
  }
}

export default {
  async fetch(request: Request, env: Entorno): Promise<Response> {
    return conCabeceras(await atender(request, env));
  },
} satisfies ExportedHandler<Entorno>;
