/* ============================================================
   VENTA: TIPOS, COMPRAS Y PAGOS
   ------------------------------------------------------------
   El navegador dice QUÉ quiere comprar; precio, cargo, cupo y si
   sigue a la venta los decide siempre la base.

   Una compra nace `pendiente` y aparta lugar HORAS_PARA_PAGAR.
   Solo marcarPagada() la pasa a `pagada`, y solo entonces sus
   boletos muestran el QR y pasan en la puerta.

   Plan gratis de Workers: máximo 50 consultas por petición y
   10 ms de CPU. Cada función de aquí usa a lo más una docena.
   ============================================================ */

import type {
  BoletoAdmin,
  CampoCompra,
  CompraAdmin,
  CompraPublica,
  EstadoCompra,
  RespuestaCompra,
  SolicitudCompra,
  TipoPublico,
} from "../compartido/api";
import { HORAS_PARA_PAGAR, MAXIMO_POR_COMPRA } from "../compartido/evento";
import { diezDigitos, pesos } from "../compartido/formato";
import { signos, type Entorno } from "./entorno";
import { codigoDe, folioNuevo, secreto } from "./firma";

export type Tipo = {
  id: string;
  nombre: string;
  descripcion: string;
  precio: number;
  cargo: number;
  cupo: number | null;
  entra_desde: number;
  cierra: number;
  a_la_venta: number;
  orden: number;
  /** Pagados más pendientes vigentes. */
  ocupados: number;
};

/* Un boleto "ocupa" cupo si su compra está pagada, o pendiente y
   todavía no vence. Igual que el disparador boletos_cupo. */
const OCUPA = `(c.estado = 'pagada' OR (c.estado = 'pendiente' AND c.vence > ?))`;

export async function leerTipos(env: Entorno, momento: number): Promise<Tipo[]> {
  const { results } = await env.DB.prepare(
    `SELECT t.*,
            (SELECT count(*) FROM boletos b JOIN compras c ON c.id = b.compra
              WHERE b.tipo = t.id AND ${OCUPA}) AS ocupados
       FROM tipos t ORDER BY t.orden, t.id`,
  )
    .bind(momento)
    .all<Tipo>();
  return results;
}

export function lugaresLibres(t: Tipo): number | null {
  return t.cupo === null ? null : Math.max(0, t.cupo - t.ocupados);
}

export async function tiposPublicos(env: Entorno, momento: number): Promise<TipoPublico[]> {
  const tipos = await leerTipos(env, momento);
  return tipos.map((t) => {
    const libres = lugaresLibres(t);
    return {
      id: t.id,
      nombre: t.nombre,
      descripcion: t.descripcion,
      precio: t.precio,
      cargo: t.cargo,
      libres,
      disponible: t.a_la_venta === 1 && t.cierra > momento && (libres === null || libres > 0),
      entraDesde: t.entra_desde,
    };
  });
}

/* ------------------------------------------------------------
   Registrar una compra
   ------------------------------------------------------------ */

function correoValido(s: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s);
}

function validar(s: SolicitudCompra): Partial<Record<CampoCompra, string>> {
  const errores: Partial<Record<CampoCompra, string>> = {};
  if (s.nombre.length < 3 || s.nombre.length > 80) errores.nombre = "Escribe tu nombre completo.";
  if (!diezDigitos(s.telefono)) errores.telefono = "Diez dígitos, con lada. Por ejemplo 614 123 4567.";
  if (s.correo !== "" && (!correoValido(s.correo) || s.correo.length > 120)) errores.correo = "Revisa el correo.";
  if (s.asistentes.length === 0) errores.boletos = "Elige al menos un boleto.";
  else if (s.asistentes.length > MAXIMO_POR_COMPRA) errores.boletos = `Máximo ${MAXIMO_POR_COMPRA} boletos por compra.`;
  else if (s.asistentes.some((a) => a.nombre.length < 3 || a.nombre.length > 80))
    errores.boletos = "Escribe el nombre completo de cada persona: el boleto queda a su nombre.";
  return errores;
}

/* Tope de ritmo: frena a un robot que llene el formulario en bucle
   para apartar todo el cupo. Cuenta intentos, no compras logradas.
     - por IP:  RITMO.porMinuto en un minuto y RITMO.porDia en 24 h
     - general: RITMO.general en un minuto, para cuidar las
       consultas diarias del plan gratis de D1. Es alto a propósito:
       un tope bajo dejaría que unas cuantas IPs cerraran la venta
       para todos. Contra un ataque con muchas IPs, el captcha. */
export const RITMO = { porMinuto: 3, porDia: 12, general: 150 } as const;

async function dentroDelRitmo(env: Entorno, origen: string, momento: number): Promise<boolean> {
  const [, conteo] = await env.DB.batch<{ total: number; minuto: number; dia: number }>([
    env.DB.prepare(`DELETE FROM intentos WHERE hora < ?`).bind(momento - 24 * 3600_000),
    env.DB.prepare(
      `SELECT (SELECT count(*) FROM intentos WHERE hora > ?1) AS total,
              (SELECT count(*) FROM intentos WHERE origen = ?2 AND hora > ?1) AS minuto,
              (SELECT count(*) FROM intentos WHERE origen = ?2 AND hora > ?3) AS dia`,
    ).bind(momento - 60_000, origen, momento - 24 * 3600_000),
  ]);
  const fila = conteo.results[0];
  if ((fila?.total ?? 0) >= RITMO.general || (fila?.minuto ?? 0) >= RITMO.porMinuto || (fila?.dia ?? 0) >= RITMO.porDia) {
    return false;
  }
  await env.DB.prepare(`INSERT INTO intentos (origen, hora) VALUES (?, ?)`).bind(origen, momento).run();
  return true;
}

/** true si ese teléfono ya tiene una compra pendiente que todavía aparta lugar. */
async function hayPendienteDelTelefono(env: Entorno, telefono: string, momento: number): Promise<boolean> {
  const fila = await env.DB.prepare(
    `SELECT 1 AS hay FROM compras WHERE telefono = ? AND estado = 'pendiente' AND vence > ? LIMIT 1`,
  )
    .bind(telefono, momento)
    .first<{ hay: number }>();
  return fila !== null;
}

const NO_SE_PUDO = "No pudimos guardar tu compra. Intenta de nuevo en un momento.";

export async function registrarCompra(
  env: Entorno,
  s: SolicitudCompra,
  origen: string,
  momento: number,
): Promise<RespuestaCompra> {
  const errores = validar(s);
  if (Object.keys(errores).length) return { ok: false, mensaje: "Revisa los datos marcados.", errores };

  if (!(await dentroDelRitmo(env, origen, momento))) {
    return { ok: false, mensaje: "Demasiados intentos seguidos. Espera un momento y vuelve a intentar." };
  }

  /* Un teléfono, una compra pendiente a la vez: así nadie aparta el
     cupo con muchas compras sin pagar. */
  if (await hayPendienteDelTelefono(env, diezDigitos(s.telefono), momento)) {
    return {
      ok: false,
      mensaje:
        "Ya hay una compra pendiente con este WhatsApp. Espera a que se confirme tu pago, o escríbele al equipo del evento si necesitas cambiarla.",
      errores: { telefono: "Este número ya tiene una compra pendiente." },
    };
  }

  const pedidos = new Map<string, number>();
  for (const a of s.asistentes) pedidos.set(a.tipo, (pedidos.get(a.tipo) ?? 0) + 1);

  const ids = [...pedidos.keys()];
  const { results: tipos } = await env.DB.prepare(
    `SELECT t.*,
            (SELECT count(*) FROM boletos b JOIN compras c ON c.id = b.compra
              WHERE b.tipo = t.id AND ${OCUPA}) AS ocupados
       FROM tipos t WHERE t.id IN (${signos(ids.length)})`,
  )
    .bind(momento, ...ids)
    .all<Tipo>();

  if (tipos.length !== pedidos.size) return { ok: false, mensaje: "Uno de los boletos ya no existe. Recarga la página." };

  /* Aviso amable antes de intentar. La garantía de verdad la da el
     disparador boletos_cupo dentro del lote, más abajo. */
  for (const t of tipos) {
    if (t.a_la_venta !== 1 || t.cierra < momento) return { ok: false, mensaje: `${t.nombre} ya no está a la venta.` };
    const libres = lugaresLibres(t);
    const quiero = pedidos.get(t.id) ?? 0;
    if (libres !== null && quiero > libres) {
      return { ok: false, mensaje: libres === 0 ? `${t.nombre} está agotado.` : `De ${t.nombre} solo quedan ${libres}.` };
    }
  }

  const porId = new Map(tipos.map((t) => [t.id, t]));
  const total = s.asistentes.reduce((suma, a) => {
    const t = porId.get(a.tipo)!;
    return suma + t.precio + t.cargo;
  }, 0);

  /* El folio es aleatorio; si choca con uno existente (casi
     imposible) el lote entero se repite una vez. */
  for (let intento = 0; intento < 2; intento++) {
    const id = crypto.randomUUID();
    const llave = secreto();
    try {
      await env.DB.batch([
        env.DB.prepare(
          `INSERT INTO compras (id, llave, nombre, telefono, correo, total, creada, vence)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        ).bind(id, llave, s.nombre, diezDigitos(s.telefono), s.correo, total, momento, momento + HORAS_PARA_PAGAR * 3600_000),
        ...s.asistentes.map((a) => {
          const t = porId.get(a.tipo)!;
          return env.DB.prepare(
            `INSERT INTO boletos (id, compra, folio, tipo, nombre, precio, cargo) VALUES (?, ?, ?, ?, ?, ?, ?)`,
          ).bind(crypto.randomUUID(), id, folioNuevo(), t.id, a.nombre, t.precio, t.cargo);
        }),
      ]);
      return { ok: true, llave };
    } catch (error) {
      const mensaje = String((error as Error)?.message ?? error);
      if (mensaje.includes("agotado")) {
        return { ok: false, mensaje: "Se acaban de agotar los lugares que pediste. Recarga la página para ver cuántos quedan." };
      }
      if (mensaje.includes("UNIQUE") && intento === 0) continue;
      console.error("[ventas] no se pudo registrar la compra:", mensaje);
      return { ok: false, mensaje: NO_SE_PUDO };
    }
  }
  return { ok: false, mensaje: NO_SE_PUDO };
}

/* ------------------------------------------------------------
   La compra, vista por el comprador
   ------------------------------------------------------------ */

type FilaBoleto = BoletoAdmin & { compra: string; entra_desde: number };

async function boletosDe(env: Entorno, compras: string[]): Promise<FilaBoleto[]> {
  if (compras.length === 0) return [];
  const { results } = await env.DB.prepare(
    `SELECT b.id, b.compra, b.folio, b.tipo, t.nombre AS tipo_nombre, t.entra_desde, b.nombre,
            e.hora AS entro, e.puerta
       FROM boletos b
       JOIN tipos t ON t.id = b.tipo
       LEFT JOIN entradas e ON e.boleto = b.id
      WHERE b.compra IN (${signos(compras.length)})
      ORDER BY t.orden, b.nombre`,
  )
    .bind(...compras)
    .all<FilaBoleto>();
  return results;
}

/** La compra de una llave, o null. La llave es la única credencial del comprador. */
export async function compraPublica(env: Entorno, llave: string): Promise<CompraPublica | null> {
  if (!/^[A-Za-z0-9_-]{20,40}$/.test(llave)) return null;
  const compra = await env.DB.prepare(`SELECT id, estado, total, vence FROM compras WHERE llave = ?`)
    .bind(llave)
    .first<{ id: string; estado: EstadoCompra; total: number; vence: number | null }>();
  if (!compra) return null;
  const pagada = compra.estado === "pagada";
  const boletos = await boletosDe(env, [compra.id]);
  return {
    estado: compra.estado,
    total: compra.total,
    vence: compra.vence,
    boletos: await Promise.all(
      boletos.map(async (b) => ({
        id: b.id,
        folio: b.folio,
        tipo: b.tipo,
        tipoNombre: b.tipo_nombre,
        nombre: b.nombre,
        entraDesde: b.entra_desde,
        entro: b.entro,
        ...(pagada && !b.entro ? { codigo: await codigoDe(env, b.folio) } : {}),
      })),
    ),
  };
}

/* ------------------------------------------------------------
   Consola
   ------------------------------------------------------------ */

/** Busca por nombre de comprador o asistente, teléfono, correo o folio. */
export async function buscarCompras(
  env: Entorno,
  texto: string,
  estado: EstadoCompra | "todas",
  limite = 60,
): Promise<CompraAdmin[]> {
  const q = texto.trim();
  const digitos = q.replace(/\D/g, "");
  const { results } = await env.DB.prepare(
    `SELECT c.* FROM compras c
      WHERE (?1 = 'todas' OR c.estado = ?1)
        AND (?2 = '' OR c.nombre LIKE '%' || ?2 || '%'
             OR (?3 <> '' AND c.telefono LIKE '%' || ?3 || '%')
             OR c.correo LIKE '%' || ?2 || '%'
             OR EXISTS (SELECT 1 FROM boletos b WHERE b.compra = c.id
                        AND (b.nombre LIKE '%' || ?2 || '%' OR b.folio = upper(?2))))
      ORDER BY c.creada DESC
      LIMIT ?4`,
  )
    .bind(estado, q, digitos.length >= 4 ? digitos : "", limite)
    .all<Omit<CompraAdmin, "boletos">>();
  const boletos = await boletosDe(
    env,
    results.map((c) => c.id),
  );
  return results.map((c) => ({
    ...c,
    boletos: boletos
      .filter((b) => b.compra === c.id)
      .map(({ id, folio, tipo, tipo_nombre, nombre, entro, puerta }) => ({ id, folio, tipo, tipo_nombre, nombre, entro, puerta })),
  }));
}

/**
 * EL ÚNICO PUNTO que pasa una compra a pagada. Hoy lo llama el
 * botón de la consola; cuando haya cobro en línea, lo llama el
 * aviso firmado del proveedor. Idempotente: repetir la misma
 * referencia sobre la misma compra no hace nada.
 */
export async function marcarPagada(
  env: Entorno,
  compraId: string,
  metodo: string,
  referencia: string,
  momento: number,
  usuario: string,
): Promise<{ ok: boolean; mensaje: string }> {
  const ref = referencia.trim() || null;
  try {
    const cambiada = await env.DB.prepare(
      `UPDATE compras SET estado = 'pagada', pagada = ?, metodo = ?, referencia = ?, vence = NULL, marcada_por = ?
        WHERE id = ? AND estado <> 'pagada' RETURNING nombre, total`,
    )
      .bind(momento, metodo.trim().slice(0, 40), ref, usuario, compraId)
      .first<{ nombre: string; total: number }>();
    if (cambiada) {
      await anotar(env, momento, usuario, "pago", `${cambiada.nombre} · ${pesos(cambiada.total)} · ${metodo.trim().slice(0, 40)}${ref ? ` · ${ref}` : ""}`);
      return { ok: true, mensaje: "Compra marcada como pagada." };
    }

    const actual = await env.DB.prepare(`SELECT estado, referencia FROM compras WHERE id = ?`)
      .bind(compraId)
      .first<{ estado: EstadoCompra; referencia: string | null }>();
    if (!actual) return { ok: false, mensaje: "Esa compra no existe." };
    if (ref && actual.referencia && actual.referencia !== ref) {
      return { ok: false, mensaje: "Esa compra ya está pagada con otra referencia." };
    }
    return { ok: true, mensaje: "Esa compra ya estaba pagada." };
  } catch (error) {
    if (String((error as Error)?.message).includes("UNIQUE")) {
      return { ok: false, mensaje: "Esa referencia de pago ya se usó en otra compra." };
    }
    console.error("[ventas] no se pudo marcar pagada:", error);
    return { ok: false, mensaje: "No se pudo marcar como pagada. Intenta de nuevo." };
  }
}

/** Cancela una compra que nadie ha usado para entrar. */
export async function cancelarCompra(
  env: Entorno,
  compraId: string,
  momento: number,
  usuario: string,
): Promise<{ ok: boolean; mensaje: string }> {
  const fila = await env.DB.prepare(
    `UPDATE compras SET estado = 'cancelada', vence = NULL, cancelada_por = ?2
      WHERE id = ?1 AND estado <> 'cancelada'
        AND NOT EXISTS (SELECT 1 FROM boletos b JOIN entradas e ON e.boleto = b.id WHERE b.compra = ?1)
      RETURNING nombre, total, estado`,
  )
    .bind(compraId, usuario)
    .first<{ nombre: string; total: number }>();
  if (!fila) return { ok: false, mensaje: "No se canceló: ya estaba cancelada o alguien ya entró con uno de sus boletos." };
  await anotar(env, momento, usuario, "cancelación", `${fila.nombre} · ${pesos(fila.total)}`);
  return { ok: true, mensaje: "Compra cancelada." };
}

/** Deja constancia de un cambio hecho desde la consola. */
export async function anotar(env: Entorno, momento: number, usuario: string, accion: string, detalle: string): Promise<void> {
  await env.DB.prepare(`INSERT INTO bitacora (hora, usuario, accion, detalle) VALUES (?, ?, ?, ?)`)
    .bind(momento, usuario, accion, detalle.slice(0, 300))
    .run();
}
