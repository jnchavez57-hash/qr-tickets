/* ============================================================
   CONSOLA DE ORGANIZADORES — /admin
   ------------------------------------------------------------
   Nombres, teléfonos y dinero. El Worker ya revisó el candado
   antes de servir esta página, y lo vuelve a revisar en cada
   llamada a /api/admin/*.
   ============================================================ */

import { useCallback, useEffect, useState, type FormEvent } from "react";
import type { Choque, CompraAdmin, EstadoCompra, FilaResumen, Movimiento } from "../compartido/api";
import { EVENTO } from "../compartido/evento";
import { diezDigitos, fechaCorta, hora, pesos } from "../compartido/formato";
import Importar from "./Importar";

const ESTADOS: (EstadoCompra | "todas")[] = ["pendiente", "pagada", "cancelada", "todas"];

type Panel = { resumen: FilaResumen[]; compras: CompraAdmin[]; choques: Choque[]; bitacora: Movimiento[]; usuario: string };

/** "2026-11-14T16:00" en hora de Chihuahua (UTC-6 todo el año) ↔ milisegundos. */
const deHoraLocal = (v: string) => Date.parse(`${v}:00-06:00`);
const aHoraLocal = (ms: number) => new Date(ms - 6 * 3600_000).toISOString().slice(0, 16);

async function enviar(ruta: string, datos: unknown): Promise<{ ok: boolean; mensaje: string }> {
  try {
    const res = await fetch(ruta, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(datos) });
    return (await res.json()) as { ok: boolean; mensaje: string };
  } catch {
    return { ok: false, mensaje: "Sin conexión. Intenta de nuevo." };
  }
}

function mensajeWhatsApp(c: CompraAdmin): string {
  const liga = `${location.origin}/compra/${c.llave}`;
  const saludo = `Hola ${c.nombre.split(" ")[0]}`;
  if (c.estado === "pagada") {
    return `${saludo}, aquí están tus boletos para el ${EVENTO.nombre} (${EVENTO.fecha}, ${EVENTO.horario}). Enseña el código de cada persona en la entrada: ${liga}`;
  }
  return `${saludo}, apartaste ${c.boletos.length} ${c.boletos.length === 1 ? "boleto" : "boletos"} para el ${EVENTO.nombre} por ${pesos(c.total)}. Para pagar: `;
}

function TarjetaCompra({ c, alCambiar }: { c: CompraAdmin; alCambiar: (aviso: string) => void }) {
  const [metodo, setMetodo] = useState("Transferencia");
  const [referencia, setReferencia] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const tel = diezDigitos(c.telefono);
  const whatsapp = tel ? `https://wa.me/52${tel}?text=${encodeURIComponent(mensajeWhatsApp(c))}` : null;
  const correo = c.correo
    ? `mailto:${c.correo}?subject=${encodeURIComponent(`Tus boletos · ${EVENTO.nombre}`)}&body=${encodeURIComponent(mensajeWhatsApp(c))}`
    : null;
  const alguienEntro = c.boletos.some((b) => b.entro);

  const accion = async (ruta: string, datos: unknown) => {
    setOcupado(true);
    const r = await enviar(ruta, datos);
    setOcupado(false);
    alCambiar(r.mensaje);
  };

  return (
    <article className={`tarjeta tarjeta-${c.estado}`}>
      <header>
        <h3>{c.nombre}</h3>
        <span className={`sello sello-${c.estado}`}>{c.estado}</span>
      </header>
      <p className="datos">
        {c.telefono && <span>{c.telefono}</span>}
        {c.correo && <span>{c.correo}</span>}
        <span>{pesos(c.total)}</span>
        <span>{fechaCorta(c.creada)}</span>
        {c.origen !== "sitio" && <span>{c.origen}</span>}
        {c.metodo && (
          <span>
            {c.metodo}
            {c.referencia ? ` · ${c.referencia}` : ""}
          </span>
        )}
        {c.marcada_por && <span>pagada por {c.marcada_por}</span>}
        {c.cancelada_por && <span>cancelada por {c.cancelada_por}</span>}
        {c.estado === "pendiente" && c.vence && <span>vence {fechaCorta(c.vence)}</span>}
      </p>
      <ul className="lista-boletos">
        {c.boletos.map((b) => (
          <li key={b.id}>
            <code>{b.folio}</code> {b.nombre} · {b.tipo_nombre}
            {b.entro && (
              <strong className="entro">
                {" "}
                · entró {hora(b.entro)} por {b.puerta}
              </strong>
            )}
          </li>
        ))}
      </ul>
      <div className="acciones">
        {c.estado === "pendiente" && (
          <form
            className="pagar"
            onSubmit={(e) => {
              e.preventDefault();
              accion("/api/admin/pagar", { compra: c.id, metodo, referencia });
            }}
          >
            <select value={metodo} onChange={(e) => setMetodo(e.target.value)} aria-label="Método de pago">
              {["Transferencia", "Efectivo", "Mercado Pago", "Tarjeta", "Cortesía", "Otro"].map((m) => (
                <option key={m}>{m}</option>
              ))}
            </select>
            <input
              value={referencia}
              onChange={(e) => setReferencia(e.target.value)}
              placeholder="Referencia (opcional)"
              maxLength={120}
              aria-label="Referencia del pago"
            />
            <button className="boton boton-chico" disabled={ocupado}>
              Marcar pagada
            </button>
          </form>
        )}
        {whatsapp && (
          <a className="boton boton-chico boton-claro" href={whatsapp} target="_blank" rel="noreferrer">
            WhatsApp
          </a>
        )}
        {correo && (
          <a className="boton boton-chico boton-claro" href={correo}>
            Correo
          </a>
        )}
        <a className="boton boton-chico boton-claro" href={`/compra/${c.llave}`} target="_blank" rel="noreferrer">
          Ver boletos
        </a>
        {c.estado !== "cancelada" && !alguienEntro && (
          <details className="cancelar">
            <summary>Cancelar…</summary>
            <button className="boton boton-chico boton-peligro" disabled={ocupado} onClick={() => accion("/api/admin/cancelar", { compra: c.id })}>
              Sí, cancelar esta compra
            </button>
          </details>
        )}
      </div>
    </article>
  );
}

function EditorTipo({ f, alCambiar }: { f: FilaResumen; alCambiar: (aviso: string) => void }) {
  const [precio, setPrecio] = useState(String(f.precio / 100));
  const [cargo, setCargo] = useState(String(f.cargo / 100));
  const [cupo, setCupo] = useState(f.cupo === null ? "" : String(f.cupo));
  const [entra, setEntra] = useState(aHoraLocal(f.entra_desde));
  const [cierra, setCierra] = useState(aHoraLocal(f.cierra));
  const [venta, setVenta] = useState(f.a_la_venta === 1);

  const guardar = async (e: FormEvent) => {
    e.preventDefault();
    const pesosACentavos = (v: string) => (/^\d{1,6}(\.\d{1,2})?$/.test(v.trim()) ? Math.round(Number(v) * 100) : NaN);
    const r = await enviar("/api/admin/tipo", {
      id: f.id,
      precio: pesosACentavos(precio),
      cargo: pesosACentavos(cargo || "0"),
      cupo: cupo.trim() === "" ? null : Number(cupo),
      aLaVenta: venta,
      entraDesde: deHoraLocal(entra),
      cierra: deHoraLocal(cierra),
    });
    alCambiar(r.mensaje);
  };

  return (
    <form onSubmit={guardar} className="tipo-admin">
      <h3>{f.nombre}</h3>
      <p className="datos">
        <span>{f.pagados} pagados</span>
        <span>{f.pendientes} apartados</span>
        <span>{f.entraron} entraron</span>
        <span>{f.cupo === null ? "sin tope" : `${Math.max(0, f.cupo - f.pagados - f.pendientes)} libres de ${f.cupo}`}</span>
      </p>
      <div className="rejilla">
        <label className="campo">
          <span>Precio ($)</span>
          <input inputMode="decimal" value={precio} onChange={(e) => setPrecio(e.target.value)} required />
        </label>
        <label className="campo">
          <span>Cargo ($)</span>
          <input inputMode="decimal" value={cargo} onChange={(e) => setCargo(e.target.value)} />
        </label>
        <label className="campo">
          <span>Cupo (vacío = sin tope)</span>
          <input inputMode="numeric" value={cupo} onChange={(e) => setCupo(e.target.value)} />
        </label>
        <label className="campo campo-hora">
          <span>Entra desde</span>
          <input type="datetime-local" value={entra} onChange={(e) => setEntra(e.target.value)} required />
        </label>
        <label className="campo campo-hora">
          <span>Cierra</span>
          <input type="datetime-local" value={cierra} onChange={(e) => setCierra(e.target.value)} required />
        </label>
        <label className="casilla">
          <input type="checkbox" checked={venta} onChange={(e) => setVenta(e.target.checked)} /> A la venta en el sitio
        </label>
      </div>
      <button className="boton boton-chico">Guardar {f.nombre}</button>
    </form>
  );
}

export default function Admin() {
  const [panel, setPanel] = useState<Panel | null>(null);
  const [error, setError] = useState("");
  const [aviso, setAviso] = useState("");
  const [q, setQ] = useState("");
  const [estado, setEstado] = useState<EstadoCompra | "todas">("pendiente");
  const [vuelta, setVuelta] = useState(0);

  useEffect(() => {
    document.title = `Consola · ${EVENTO.nombre}`;
  }, []);

  const cargar = useCallback(async (texto: string, est: string) => {
    try {
      const res = await fetch(`/api/admin/panel?${new URLSearchParams({ q: texto, estado: est })}`, { cache: "no-store" });
      if (!res.ok) throw new Error(String(res.status));
      setPanel((await res.json()) as Panel);
      setError("");
    } catch {
      setError("No se pudo cargar la consola. Revisa la conexión y recarga.");
    }
  }, []);

  useEffect(() => {
    cargar(q, estado);
    // Solo al abrir, al buscar o después de un cambio.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cargar, vuelta]);

  const alCambiar = (m: string) => {
    setAviso(m);
    setVuelta((n) => n + 1);
  };

  if (!panel) {
    return <main className="admin">{error ? <p>{error}</p> : <p>Cargando…</p>}</main>;
  }

  const totales = panel.resumen.reduce(
    (t, f) => ({
      pagados: t.pagados + f.pagados,
      pendientes: t.pendientes + f.pendientes,
      entraron: t.entraron + f.entraron,
      cobrado: t.cobrado + f.cobrado,
    }),
    { pagados: 0, pendientes: 0, entraron: 0, cobrado: 0 },
  );

  return (
    <main className="admin">
      <header className="admin-cabeza">
        <h1>{EVENTO.nombre}</h1>
        <p className="quien">
          Entraste como <strong>{panel.usuario}</strong>
        </p>
        <nav>
          <a href="/api/admin/exportar">Descargar CSV</a>
          <a href="/acceso">Escáner</a>
        </nav>
      </header>

      {aviso && (
        <p className="aviso-admin" role="status" onClick={() => setAviso("")}>
          {aviso}
        </p>
      )}
      {error && <p className="aviso-admin">{error}</p>}

      <section aria-labelledby="t-resumen">
        <h2 id="t-resumen">Resumen</h2>
        <div className="cifras">
          <div>
            <strong>{totales.pagados}</strong> boletos pagados
          </div>
          <div>
            <strong>{totales.pendientes}</strong> apartados sin pagar
          </div>
          <div>
            <strong>{totales.entraron}</strong> ya entraron
          </div>
          <div>
            <strong>{pesos(totales.cobrado)}</strong> cobrado en el sitio
          </div>
        </div>
      </section>

      <section aria-labelledby="t-tipos">
        <h2 id="t-tipos">Tipos de boleto</h2>
        <div className="tipos-admin">
          {panel.resumen.map((f) => (
            <EditorTipo key={`${f.id}-${vuelta}`} f={f} alCambiar={alCambiar} />
          ))}
        </div>
        <p className="nota">Horas de Chihuahua. Cambiar precio o cargo no toca las compras ya hechas.</p>
      </section>

      <section aria-labelledby="t-compras">
        <h2 id="t-compras">Compras</h2>
        <form
          className="buscador"
          onSubmit={(e) => {
            e.preventDefault();
            setVuelta((n) => n + 1);
          }}
        >
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nombre, teléfono, correo o folio" aria-label="Buscar" />
          <select
            value={estado}
            onChange={(e) => {
              setEstado(e.target.value as EstadoCompra | "todas");
              cargar(q, e.target.value);
            }}
            aria-label="Estado"
          >
            {ESTADOS.map((e) => (
              <option key={e} value={e}>
                {e === "todas" ? "Todas" : e[0].toUpperCase() + e.slice(1) + "s"}
              </option>
            ))}
          </select>
          <button className="boton boton-chico">Buscar</button>
        </form>
        {panel.compras.length === 0 ? (
          <p className="nota">No hay compras con ese filtro.</p>
        ) : (
          <div className="tarjetas">
            {panel.compras.map((c) => (
              <TarjetaCompra key={`${c.id}-${vuelta}`} c={c} alCambiar={alCambiar} />
            ))}
          </div>
        )}
        {panel.compras.length === 60 && <p className="nota">Se muestran las 60 más recientes. Usa el buscador para ver otras.</p>}
      </section>

      <section aria-labelledby="t-choques">
        <h2 id="t-choques">Choques del modo sin señal</h2>
        {panel.choques.length === 0 ? (
          <p className="nota">Ninguno.</p>
        ) : (
          <div className="tabla-envoltura">
            <table className="tabla">
              <thead>
                <tr>
                  <th>Hora</th>
                  <th>Folio</th>
                  <th>Qué pasó</th>
                  <th>Puerta</th>
                  <th>Detalle</th>
                </tr>
              </thead>
              <tbody>
                {panel.choques.map((ch) => (
                  <tr key={ch.id}>
                    <td>{hora(ch.hora)}</td>
                    <td>
                      <code>{ch.folio}</code>
                    </td>
                    <td>{{ doble: "Entró dos veces", "no-pagado": "Sin pago", "no-valido": "No existe" }[ch.motivo] ?? ch.motivo}</td>
                    <td>{ch.puerta}</td>
                    <td>{ch.detalle}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section aria-labelledby="t-movimientos">
        <h2 id="t-movimientos">Movimientos</h2>
        <p className="nota">Cada cambio hecho desde esta consola, con quién lo hizo. Los 100 más recientes.</p>
        {panel.bitacora.length === 0 ? (
          <p className="nota">Todavía no hay movimientos.</p>
        ) : (
          <div className="tabla-envoltura">
            <table className="tabla">
              <thead>
                <tr>
                  <th>Cuándo</th>
                  <th>Quién</th>
                  <th>Qué</th>
                  <th>Detalle</th>
                </tr>
              </thead>
              <tbody>
                {panel.bitacora.map((m) => (
                  <tr key={m.id}>
                    <td>{fechaCorta(m.hora)}</td>
                    <td>{m.usuario}</td>
                    <td>{m.accion}</td>
                    <td>{m.detalle}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section aria-labelledby="t-importar">
        <h2 id="t-importar">Importar boletos de StarTickets</h2>
        <p className="nota">
          Primero revisa la vista previa. Los importados quedan pagados y cada persona recibe su QR nuevo con el botón de
          WhatsApp de su compra.
        </p>
        <Importar alTerminar={alCambiar} />
      </section>
    </main>
  );
}
