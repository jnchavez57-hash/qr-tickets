/* ============================================================
   ENTRADA AL EVENTO — LO QUE DECIDE LA PUERTA
   ------------------------------------------------------------
   Detrás del candado de /acceso.

   El "un solo uso" lo garantiza la base: `entradas.boleto` es
   llave primaria y se inserta con ON CONFLICT DO NOTHING. D1
   atiende una consulta a la vez, así que si dos puertas mandan el
   mismo QR al mismo tiempo, una entra y la otra recibe "ya se usó".
   ============================================================ */

import type {
  BoletoLista,
  EntradaPendiente,
  ListaAcceso,
  Resultado,
  ResultadoSincronizado,
} from "../compartido/api";
import { folioValido, normalizarFolio } from "../compartido/codigo";
import { dentroDeVentana } from "../compartido/ventana";
import { signos, type Entorno } from "./entorno";
import { verificarCodigo } from "./firma";

type Fila = {
  id: string;
  folio: string;
  nombre: string;
  tipo: string;
  tipo_nombre: string;
  entra_desde: number;
  cierra: number;
  estado: string;
  codigo_externo: string | null;
};

const SELECCION = `SELECT b.id, b.folio, b.nombre, b.tipo, t.nombre AS tipo_nombre,
                          t.entra_desde, t.cierra, c.estado, b.codigo_externo
                     FROM boletos b
                     JOIN tipos t ON t.id = b.tipo
                     JOIN compras c ON c.id = b.compra`;

export async function hashExterno(codigo: string): Promise<string> {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(codigo.trim()));
  return Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Lo escaneado o tecleado, reducido a lo que se busca en la base. */
async function aClave(env: Entorno, entrada: { codigo?: string; folio?: string }): Promise<{ folio?: string; externo?: string } | null> {
  if (entrada.codigo) {
    const folio = await verificarCodigo(env, entrada.codigo);
    if (folio) return { folio };
    /* No es un QR nuestro: puede ser el código de un boleto de StarTickets importado. */
    const externo = entrada.codigo.trim().slice(0, 200);
    return externo ? { externo } : null;
  }
  if (entrada.folio) {
    const folio = normalizarFolio(entrada.folio);
    return folioValido(folio) ? { folio } : null;
  }
  return null;
}

function datos(f: Fila): Pick<Resultado, "folio" | "nombre" | "tipo" | "tipoNombre"> {
  return { folio: f.folio, nombre: f.nombre, tipo: f.tipo, tipoNombre: f.tipo_nombre };
}

const limpiarPuerta = (p: string) => p.trim().slice(0, 40) || "Sin nombre";

/** Escaneo con señal: decide y, si pasa, marca. A lo más tres consultas. */
export async function registrarEntrada(
  env: Entorno,
  entrada: { codigo?: string; folio?: string; puerta: string },
  momento: number,
): Promise<Resultado> {
  const clave = await aClave(env, entrada);
  if (!clave) return { veredicto: "no-valido" };
  const fila = clave.folio
    ? await env.DB.prepare(`${SELECCION} WHERE b.folio = ?`).bind(clave.folio).first<Fila>()
    : await env.DB.prepare(`${SELECCION} WHERE b.codigo_externo = ?`).bind(clave.externo).first<Fila>();
  if (!fila) return { veredicto: "no-valido" };
  if (fila.estado !== "pagada") return { veredicto: "no-pagado", estado: fila.estado, ...datos(fila) };

  if (momento < fila.entra_desde) {
    /* No se marca: el boleto sigue sirviendo a su hora. */
    return { veredicto: "todavia-no", hora: new Date(fila.entra_desde).toISOString(), ...datos(fila) };
  }
  if (momento > fila.cierra) return { veredicto: "cerrado", ...datos(fila) };

  const nueva = await env.DB.prepare(
    `INSERT INTO entradas (boleto, puerta, hora, modo, registrada) VALUES (?, ?, ?, 'linea', ?)
     ON CONFLICT (boleto) DO NOTHING RETURNING boleto`,
  )
    .bind(fila.id, limpiarPuerta(entrada.puerta), momento, momento)
    .first();
  if (nueva) return { veredicto: "adelante", ...datos(fila) };

  const previa = await env.DB.prepare(`SELECT puerta, hora FROM entradas WHERE boleto = ?`)
    .bind(fila.id)
    .first<{ puerta: string; hora: number }>();
  return {
    veredicto: "ya-usado",
    hora: previa ? new Date(previa.hora).toISOString() : undefined,
    puerta: previa?.puerta,
    ...datos(fila),
  };
}

/* ------------------------------------------------------------
   Sin señal
   ------------------------------------------------------------ */

/** Tope de entradas por lote: con 2 consultas por entrada más 3 fijas,
    15 caben holgadas en las 50 consultas por petición del plan gratis. */
export const MAXIMO_LOTE = 15;

/**
 * Recibe lo que un teléfono dejó pasar sin señal. La persona ya
 * está adentro, así que aquí no se rechaza nada: se registra, y
 * lo que no cuadra queda en `choques` para los organizadores. El
 * mismo lote puede llegar dos veces si se cortó la señal a medio
 * envío; eso se reconoce y no cuenta como choque.
 */
export async function sincronizar(
  env: Entorno,
  pendientes: EntradaPendiente[],
  momento: number,
): Promise<ResultadoSincronizado[]> {
  const lote = pendientes.slice(0, MAXIMO_LOTE);
  const tope = momento + 5 * 60_000;
  const claves = await Promise.all(lote.map((p) => aClave(env, p)));

  /* 1. Una sola consulta para todos los boletos del lote. */
  const folios = claves.flatMap((c) => (c?.folio ? [c.folio] : []));
  const externos = claves.flatMap((c) => (c?.externo ? [c.externo] : []));
  const condiciones = [
    ...(folios.length ? [`b.folio IN (${signos(folios.length)})`] : []),
    ...(externos.length ? [`b.codigo_externo IN (${signos(externos.length)})`] : []),
  ];
  const filas = condiciones.length
    ? (await env.DB.prepare(`${SELECCION} WHERE ${condiciones.join(" OR ")}`).bind(...folios, ...externos).all<Fila>()).results
    : [];
  const porFolio = new Map(filas.map((f) => [f.folio, f]));
  const porExterno = new Map(filas.filter((f) => f.codigo_externo).map((f) => [f.codigo_externo!, f]));

  /* 2. Un lote con un intento de entrada por boleto. */
  const casos = lote.map((p, i) => {
    const c = claves[i];
    const fila = c?.folio ? porFolio.get(c.folio) : c?.externo ? porExterno.get(c.externo) : undefined;
    return { p, fila, puerta: limpiarPuerta(p.puerta), hora: Math.min(Number(p.hora) || momento, tope) };
  });
  const conBoleto = casos.filter((c) => c.fila);
  const insertadas = conBoleto.length
    ? await env.DB.batch(
        conBoleto.map((c) =>
          env.DB.prepare(
            `INSERT INTO entradas (boleto, puerta, hora, modo, registrada) VALUES (?, ?, ?, 'sin-senal', ?)
             ON CONFLICT (boleto) DO NOTHING RETURNING boleto`,
          ).bind(c.fila!.id, c.puerta, c.hora, momento),
        ),
      )
    : [];
  /* Por renglón del lote, no por boleto: si el mismo boleto viene
     dos veces (dos puertas sin señal), solo el primero entró. */
  const entro = new Set<(typeof casos)[number]>();
  insertadas.forEach((r, i) => {
    if (r.results.length) entro.add(conBoleto[i]);
  });

  /* 3. Para los que no entraron, de dónde y cuándo había entrado el boleto. */
  const yaEstaban = [...new Set(conBoleto.filter((c) => !entro.has(c)).map((c) => c.fila!.id))];
  const previas = yaEstaban.length
    ? (
        await env.DB.prepare(`SELECT boleto, puerta, hora FROM entradas WHERE boleto IN (${signos(yaEstaban.length)})`)
          .bind(...yaEstaban)
          .all<{ boleto: string; puerta: string; hora: number }>()
      ).results
    : [];
  const previaDe = new Map(previas.map((e) => [e.boleto, e]));

  /* 4. Resultados y choques, en un solo lote al final. */
  const choques: D1PreparedStatement[] = [];
  const choque = (folio: string, motivo: string, puerta: string, hora: number, detalle: string) =>
    choques.push(
      env.DB.prepare(`INSERT INTO choques (folio, motivo, puerta, hora, detalle, registrado) VALUES (?, ?, ?, ?, ?, ?)`).bind(
        folio.slice(0, 200),
        motivo,
        puerta,
        hora,
        detalle.slice(0, 300),
        momento,
      ),
    );

  const resultados: ResultadoSincronizado[] = casos.map((c) => {
    if (!c.fila) {
      choque(c.p.folio || c.p.codigo || "?", "no-valido", c.puerta, c.hora, "No existe en la base");
      return { veredicto: "choque", motivo: "no-valido" };
    }
    const f = c.fila;
    if (f.estado !== "pagada") choque(f.folio, "no-pagado", c.puerta, c.hora, `${f.nombre} · compra ${f.estado}`);
    if (entro.has(c)) return f.estado === "pagada" ? { veredicto: "registrada" } : { veredicto: "choque", motivo: "no-pagado" };
    const previa = previaDe.get(f.id);
    if (previa && previa.puerta === c.puerta && Math.abs(previa.hora - c.hora) < 2000) return { veredicto: "repetida" };
    choque(
      f.folio,
      "doble",
      c.puerta,
      c.hora,
      `${f.nombre} ya había entrado por ${previa?.puerta ?? "?"} a las ${previa ? new Date(previa.hora).toISOString() : "?"}`,
    );
    return { veredicto: "choque", motivo: "doble" };
  });

  if (choques.length) await env.DB.batch(choques);
  return resultados;
}

/* ------------------------------------------------------------
   Lista para el modo sin señal
   ------------------------------------------------------------ */

/**
 * Solo boletos PAGADOS. Nunca lleva firmas ni llaves privadas: un
 * teléfono perdido no sirve para fabricar QR. Los códigos de
 * StarTickets viajan como hash por la misma razón.
 *
 * Con `desde` manda solo lo que cambió (pagados y entradas nuevas):
 * cada teléfono pide cambios cada minuto y la lista completa rara
 * vez, para no gastar las lecturas diarias del plan gratis de D1.
 */
export async function listaAcceso(env: Entorno, desde: number, momento: number): Promise<ListaAcceso> {
  const { results: filasTipos } = await env.DB.prepare(`SELECT id, nombre, entra_desde, cierra FROM tipos ORDER BY orden`).all<{
    id: string;
    nombre: string;
    entra_desde: number;
    cierra: number;
  }>();
  const tipos = filasTipos.map((t) => ({ id: t.id, nombre: t.nombre, entraDesde: t.entra_desde, cierra: t.cierra }));

  /* Fuera de la ventana del evento no viajan nombres ni folios: una
     lista completa y vacía, que además hace que el escáner borre la
     suya (compartido/ventana.ts). */
  if (!dentroDeVentana(tipos, momento)) {
    return { ahora: momento, completa: true, tipos, boletos: [], entraron: [], fueraDeVentana: true };
  }

  const completa = desde <= 0;

  const { results: filas } = await env.DB.prepare(
    `SELECT b.folio, b.nombre, b.tipo, (e.boleto IS NOT NULL) AS entro, b.codigo_hash
       FROM compras c
       JOIN boletos b ON b.compra = c.id
       LEFT JOIN entradas e ON e.boleto = b.id
      WHERE c.estado = 'pagada' ${completa ? "" : "AND c.pagada > ?"}`,
  )
    .bind(...(completa ? [] : [desde - 5000]))
    .all<{ folio: string; nombre: string; tipo: string; entro: number; codigo_hash: string | null }>();

  const entraron = completa
    ? []
    : (
        await env.DB.prepare(
          `SELECT b.folio FROM entradas e JOIN boletos b ON b.id = e.boleto WHERE e.registrada > ?`,
        )
          .bind(desde - 5000)
          .all<{ folio: string }>()
      ).results.map((r) => r.folio);

  /* El hash del código externo se calcula al importar, no aquí:
     2,000 hashes por descarga gastarían el CPU de la petición. */
  const boletos: BoletoLista[] = filas.map((b) => ({
    f: b.folio,
    n: b.nombre,
    t: b.tipo,
    e: b.entro ? (1 as const) : (0 as const),
    ...(b.codigo_hash ? { x: b.codigo_hash } : {}),
  }));

  return { ahora: momento, completa, tipos, boletos, entraron };
}
