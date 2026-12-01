/* ============================================================
   CONSOLA DE ORGANIZADORES — LECTURAS Y CAMBIOS
   ------------------------------------------------------------
   Detrás del candado de /admin. Aquí sí hay nombres, teléfonos
   y dinero.
   ============================================================ */

import type { Choque, FilaResumen, Importacion, Movimiento } from "../compartido/api";
import { aCSV, adivinarSeparador, parseCSV } from "../compartido/csv";
import { diezDigitos } from "../compartido/formato";
import { signos, type Entorno } from "./entorno";
import { hashExterno } from "./acceso";
import { folioNuevo, secreto } from "./firma";
import { anotar } from "./ventas";
import { pesos } from "../compartido/formato";

export async function resumen(env: Entorno, momento: number): Promise<FilaResumen[]> {
  const { results } = await env.DB.prepare(
    `SELECT t.id, t.nombre, t.precio, t.cargo, t.cupo, t.a_la_venta, t.entra_desde, t.cierra,
            count(CASE WHEN c.estado = 'pagada' THEN 1 END) AS pagados,
            count(CASE WHEN c.estado = 'pendiente' AND c.vence > ? THEN 1 END) AS pendientes,
            count(e.boleto) AS entraron,
            coalesce(sum(CASE WHEN c.estado = 'pagada' AND c.origen = 'sitio' THEN b.precio + b.cargo END), 0) AS cobrado
       FROM tipos t
       LEFT JOIN boletos b ON b.tipo = t.id
       LEFT JOIN compras c ON c.id = b.compra
       LEFT JOIN entradas e ON e.boleto = b.id
      GROUP BY t.id
      ORDER BY t.orden`,
  )
    .bind(momento)
    .all<FilaResumen>();
  return results;
}

export async function leerChoques(env: Entorno): Promise<Choque[]> {
  const { results } = await env.DB.prepare(
    `SELECT id, folio, motivo, puerta, hora, detalle FROM choques ORDER BY hora DESC LIMIT 200`,
  ).all<Choque>();
  return results;
}

export async function leerBitacora(env: Entorno): Promise<Movimiento[]> {
  const { results } = await env.DB.prepare(
    `SELECT id, hora, usuario, accion, detalle FROM bitacora ORDER BY hora DESC, id DESC LIMIT 100`,
  ).all<Movimiento>();
  return results;
}

export async function actualizarTipo(
  env: Entorno,
  id: string,
  c: { precio: number; cargo: number; cupo: number | null; aLaVenta: boolean; entraDesde: number; cierra: number },
  momento: number,
  usuario: string,
): Promise<{ ok: boolean; mensaje: string }> {
  const enteros = [c.precio, c.cargo, c.entraDesde, c.cierra].every((n) => Number.isInteger(n) && n >= 0);
  if (!enteros || (c.cupo !== null && !(Number.isInteger(c.cupo) && c.cupo >= 0))) {
    return { ok: false, mensaje: "Revisa los números del tipo de boleto." };
  }
  if (c.cierra <= c.entraDesde) return { ok: false, mensaje: "El cierre debe ser después de la entrada." };
  const fila = await env.DB.prepare(
    `UPDATE tipos SET precio = ?, cargo = ?, cupo = ?, a_la_venta = ?, entra_desde = ?, cierra = ? WHERE id = ? RETURNING id`,
  )
    .bind(c.precio, c.cargo, c.cupo, c.aLaVenta ? 1 : 0, c.entraDesde, c.cierra, id)
    .first();
  if (!fila) return { ok: false, mensaje: "Ese tipo no existe." };
  const hora = (ms: number) => new Date(ms - 6 * 3600_000).toISOString().slice(0, 16).replace("T", " ");
  await anotar(
    env,
    momento,
    usuario,
    "tipo de boleto",
    `${id}: precio ${pesos(c.precio)}, cargo ${pesos(c.cargo)}, cupo ${c.cupo ?? "sin tope"}, ${c.aLaVenta ? "a la venta" : "sin venta"}, entra ${hora(c.entraDesde)}, cierra ${hora(c.cierra)}`,
  );
  return { ok: true, mensaje: "Guardado." };
}

/* ------------------------------------------------------------
   Importar lo vendido en StarTickets
   ------------------------------------------------------------
   El plan gratis permite 50 consultas por petición, así que la
   consola manda el archivo varias veces y cada vez se importa un
   tramo de POR_TRAMO compras, empezando en `desde`. Repetir un
   tramo no duplica nada: se omite lo que ya está.
   ------------------------------------------------------------ */

type Renglon = { nombre: string; correo: string; telefono: string; tipo: string; codigo: string };

const POR_TRAMO = 5;

const sinAcentos = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();

/* Los nombres de columna del export no se conocen todavía, así que
   se reconocen por palabras. Si el archivo trae otros, se agregan aquí. */
const COLUMNAS: Record<keyof Renglon, string[]> = {
  nombre: ["nombre", "name", "asistente", "titular", "cliente", "comprador"],
  correo: ["correo", "email", "e-mail", "mail"],
  telefono: ["telefono", "tel", "celular", "phone", "movil", "whatsapp"],
  tipo: ["tipo", "boleto", "zona", "seccion", "localidad", "ticket", "acceso", "categoria"],
  codigo: ["codigo", "code", "barcode", "barras", "qr", "folio", "id boleto", "ticket id"],
};

function ubicarColumnas(encabezados: string[]): Partial<Record<keyof Renglon, number>> {
  const normal = encabezados.map(sinAcentos);
  const ubicadas: Partial<Record<keyof Renglon, number>> = {};
  const usadas = new Set<number>();
  /* Código primero: "ticket id" no debe tomarse como tipo. */
  for (const campo of ["codigo", "correo", "telefono", "nombre", "tipo"] as (keyof Renglon)[]) {
    const i = normal.findIndex((h, j) => !usadas.has(j) && COLUMNAS[campo].some((p) => h === p || h.includes(p)));
    if (i >= 0) {
      ubicadas[campo] = i;
      usadas.add(i);
    }
  }
  return ubicadas;
}

const tipoDe = (texto: string) => (sinAcentos(texto).includes("vip") ? "vip" : "general");

export async function importarStarTickets(
  env: Entorno,
  texto: string,
  confirmar: boolean,
  desde: number,
  momento: number,
  usuario: string,
): Promise<Importacion> {
  const filas = parseCSV(texto.replace(/^﻿/, ""), adivinarSeparador(texto));
  const base: Importacion = { ok: false, mensaje: "", columnas: [], renglones: 0, compras: 0, porTipo: {}, errores: [] };
  if (filas.length < 2) return { ...base, mensaje: "El archivo está vacío o no es un CSV." };

  const encabezados = filas[0];
  const col = ubicarColumnas(encabezados);
  base.columnas = (Object.keys(col) as (keyof Renglon)[]).map((k) => `${k} ← "${encabezados[col[k]!]}"`);
  if (col.nombre === undefined) {
    return { ...base, mensaje: `No encontré la columna del nombre. Columnas del archivo: ${encabezados.join(", ")}` };
  }

  const renglones: Renglon[] = [];
  filas.slice(1).forEach((f, i) => {
    const r: Renglon = {
      nombre: (f[col.nombre!] ?? "").trim().slice(0, 80),
      correo: col.correo !== undefined ? (f[col.correo] ?? "").trim().toLowerCase().slice(0, 120) : "",
      telefono: col.telefono !== undefined ? diezDigitos(f[col.telefono] ?? "") : "",
      tipo: tipoDe(col.tipo !== undefined ? (f[col.tipo] ?? "") : ""),
      codigo: col.codigo !== undefined ? (f[col.codigo] ?? "").trim().slice(0, 200) : "",
    };
    if (r.nombre.length < 2) base.errores.push(`Renglón ${i + 2}: sin nombre, se omite.`);
    else renglones.push(r);
  });

  /* Una compra por persona que compró: se agrupa por correo o
     teléfono; si no hay ninguno, cada renglón es su propia compra. */
  const grupos = new Map<string, Renglon[]>();
  renglones.forEach((r, i) => {
    const clave = r.correo || r.telefono || `renglon-${i}`;
    grupos.set(clave, [...(grupos.get(clave) ?? []), r]);
  });
  const lista = [...grupos.values()];

  base.renglones = renglones.length;
  base.compras = lista.length;
  for (const r of renglones) base.porTipo[r.tipo] = (base.porTipo[r.tipo] ?? 0) + 1;
  if (col.codigo === undefined) {
    base.errores.push(
      "El archivo no trae columna de código: los boletos de StarTickets no podrán escanearse y cada persona necesitará su QR nuevo. Si se importa dos veces, se evitan repetidos por nombre y contacto.",
    );
  }
  if (!confirmar) return { ...base, ok: true, mensaje: "Vista previa. Revisa los números y confirma para importar." };

  const tramo = lista.slice(desde, desde + POR_TRAMO);
  const delTramo = tramo.flat();

  /* Qué ya está, en una o dos consultas. */
  const codigos = delTramo.filter((r) => r.codigo).map((r) => r.codigo);
  const yaCodigos = new Set(
    codigos.length
      ? (
          await env.DB.prepare(`SELECT codigo_externo FROM boletos WHERE codigo_externo IN (${signos(codigos.length)})`)
            .bind(...codigos)
            .all<{ codigo_externo: string }>()
        ).results.map((r) => r.codigo_externo)
      : [],
  );
  const sinCodigo = delTramo.filter((r) => !r.codigo);
  const yaPersonas = new Set(
    sinCodigo.length
      ? (
          await env.DB.prepare(
            `SELECT b.nombre || '|' || b.tipo || '|' || c.correo || '|' || c.telefono AS clave
               FROM boletos b JOIN compras c ON c.id = b.compra
              WHERE c.origen = 'startickets' AND b.nombre IN (${signos(sinCodigo.length)})`,
          )
            .bind(...sinCodigo.map((r) => r.nombre))
            .all<{ clave: string }>()
        ).results.map((r) => r.clave)
      : [],
  );
  const yaEsta = (r: Renglon) =>
    r.codigo ? yaCodigos.has(r.codigo) : yaPersonas.has(`${r.nombre}|${r.tipo}|${r.correo}|${r.telefono}`);

  const sentencias: D1PreparedStatement[] = [];
  let importados = 0;
  let omitidos = 0;
  for (const grupo of tramo) {
    const nuevos = grupo.filter((r) => !yaEsta(r));
    omitidos += grupo.length - nuevos.length;
    if (nuevos.length === 0) continue;
    const id = crypto.randomUUID();
    const primero = nuevos[0];
    sentencias.push(
      env.DB.prepare(
        `INSERT INTO compras (id, llave, nombre, telefono, correo, estado, metodo, origen, creada, pagada)
         VALUES (?, ?, ?, ?, ?, 'pagada', 'StarTickets', 'startickets', ?, ?)`,
      ).bind(id, secreto(), primero.nombre, primero.telefono, primero.correo, momento, momento),
    );
    for (const r of nuevos) {
      sentencias.push(
        env.DB.prepare(
          `INSERT INTO boletos (id, compra, folio, tipo, nombre, codigo_externo, codigo_hash) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        ).bind(crypto.randomUUID(), id, folioNuevo(), r.tipo, r.nombre, r.codigo || null, r.codigo ? await hashExterno(r.codigo) : null),
      );
      importados++;
    }
  }

  try {
    if (sentencias.length) await env.DB.batch(sentencias);
  } catch (error) {
    const m = String((error as Error)?.message);
    console.error("[admin] importación fallida:", m);
    return {
      ...base,
      mensaje: m.includes("UNIQUE")
        ? "El archivo trae un código repetido. Este tramo no se importó; revisa el archivo."
        : "Este tramo de la importación falló y no se guardó. Intenta de nuevo.",
    };
  }

  if (importados) await anotar(env, momento, usuario, "importación", `${importados} boletos de StarTickets`);
  const siguiente = desde + POR_TRAMO < lista.length ? desde + POR_TRAMO : null;
  return {
    ...base,
    ok: true,
    importados,
    omitidos,
    siguiente,
    mensaje: `Tramo importado: ${importados} boletos${omitidos ? `, ${omitidos} ya estaban` : ""}.`,
  };
}

/* ------------------------------------------------------------
   Exportar
   ------------------------------------------------------------ */

/* El CSV NO lleva la liga de la compra (/compra/<llave>): esa liga es
   la credencial del comprador y abre sus QR. Un archivo se reenvía
   fácil; para mandarle su liga a alguien está el botón de WhatsApp
   de la consola. */
export async function exportarCSV(env: Entorno): Promise<string> {
  const { results } = await env.DB.prepare(
    `SELECT b.folio, b.nombre AS asistente, t.nombre AS tipo, c.nombre AS comprador, c.telefono, c.correo,
            c.estado, b.precio, b.cargo, c.metodo, c.referencia, c.origen, c.creada, c.pagada,
            e.hora AS entro, e.puerta, e.modo
       FROM boletos b
       JOIN tipos t ON t.id = b.tipo
       JOIN compras c ON c.id = b.compra
       LEFT JOIN entradas e ON e.boleto = b.id
      ORDER BY c.creada, b.nombre`,
  ).all<Record<string, string | number | null>>();
  const fecha = (v: unknown) => (typeof v === "number" ? new Date(v).toISOString() : "");
  return aCSV(
    ["Folio", "Asistente", "Tipo", "Comprador", "Teléfono", "Correo", "Estado", "Precio", "Cargo", "Método", "Referencia", "Origen", "Creada", "Pagada", "Entró", "Puerta", "Modo"],
    results.map((f) => [
      f.folio, f.asistente, f.tipo, f.comprador, f.telefono, f.correo, f.estado,
      Number(f.precio) / 100, Number(f.cargo) / 100, f.metodo, f.referencia ?? "", f.origen,
      fecha(f.creada), fecha(f.pagada), fecha(f.entro), f.puerta ?? "", f.modo ?? "",
    ]),
  );
}
