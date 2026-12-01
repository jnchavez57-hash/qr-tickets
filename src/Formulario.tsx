"use client";

import { useState, type FormEvent } from "react";
import type { CampoCompra, RespuestaCompra, TipoPublico } from "../compartido/api";
import { hora, pesos } from "../compartido/formato";
import Captcha from "./Captcha";

type Estado = { mensaje: string; errores: Partial<Record<CampoCompra, string>> };

export default function Formulario({
  tipos,
  maximo,
  captcha,
}: {
  tipos: TipoPublico[];
  maximo: number;
  /** Llave pública de Turnstile, o null si el captcha está apagado. */
  captcha: string | null;
}) {
  const [estado, setEstado] = useState<Estado>({ mensaje: "", errores: {} });
  const [enviando, setEnviando] = useState(false);
  const [trampa, setTrampa] = useState("");
  const [token, setToken] = useState("");
  const [reinicio, setReinicio] = useState(0);
  const [cantidades, setCantidades] = useState<Record<string, number>>({});
  const [nombres, setNombres] = useState<Record<string, string>>({});
  const [comprador, setComprador] = useState({ nombre: "", telefono: "", correo: "" });

  const total = Object.values(cantidades).reduce((a, b) => a + b, 0);
  /* La clave es tipo + número, así que quitar un General no le
     mueve el nombre a nadie del VIP. */
  const asistentes = tipos.flatMap((t) =>
    Array.from({ length: cantidades[t.id] ?? 0 }, (_, k) => ({ ...t, clave: `${t.id}-${k}` })),
  );
  const importe = asistentes.reduce((s, t) => s + t.precio + t.cargo, 0);
  const hayCargo = tipos.some((t) => t.cargo > 0);

  async function enviar(e: FormEvent) {
    e.preventDefault();
    if (captcha && !token) {
      setEstado({ mensaje: "Marca la casilla de verificación antes de apartar.", errores: {} });
      return;
    }
    setEnviando(true);
    try {
      const res = await fetch("/api/comprar", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...comprador,
          asistentes: asistentes.map((t) => ({ tipo: t.id, nombre: nombres[t.clave] ?? "" })),
          sitioWeb: trampa,
          ...(captcha ? { captcha: token } : {}),
        }),
      });
      const r = (await res.json()) as RespuestaCompra;
      if (r.ok) {
        location.assign(`/compra/${r.llave}`);
        return;
      }
      setEstado({ mensaje: r.mensaje, errores: r.errores ?? {} });
    } catch {
      setEstado({ mensaje: "No hay conexión. Revisa tu internet e intenta de nuevo.", errores: {} });
    }
    /* Un token de Turnstile sirve una sola vez: se pide otro. */
    if (captcha) setReinicio((n) => n + 1);
    setEnviando(false);
  }

  function cambiar(tipo: TipoPublico, delta: number) {
    setCantidades((c) => {
      const actual = c[tipo.id] ?? 0;
      const tope = Math.min(tipo.libres ?? Infinity, actual + (maximo - total));
      return { ...c, [tipo.id]: Math.max(0, Math.min(actual + delta, tope)) };
    });
  }

  return (
    <form onSubmit={enviar} className="formulario" noValidate>
      <fieldset className="tipos">
        <legend>1. Elige tus boletos</legend>
        {tipos.map((t) => {
          const n = cantidades[t.id] ?? 0;
          return (
            <div key={t.id} className={`tipo tipo-${t.id}${t.disponible ? "" : " agotado"}`}>
              <div className="tipo-texto">
                <h3>{t.nombre}</h3>
                <p>{t.descripcion}</p>
                <p className="tipo-entra">Entrada desde las {hora(t.entraDesde)}</p>
              </div>
              <div className="tipo-compra">
                <p className="precio">
                  {pesos(t.precio)}
                  {t.cargo > 0 && <small> + {pesos(t.cargo)} de cargo</small>}
                </p>
                {t.disponible ? (
                  <div className="contador" aria-label={`Cantidad de ${t.nombre}`}>
                    <button type="button" onClick={() => cambiar(t, -1)} disabled={n === 0} aria-label="Quitar uno">
                      −
                    </button>
                    <output aria-live="polite">{n}</output>
                    <button
                      type="button"
                      onClick={() => cambiar(t, 1)}
                      disabled={total >= maximo || (t.libres !== null && n >= t.libres)}
                      aria-label="Agregar uno"
                    >
                      +
                    </button>
                  </div>
                ) : (
                  <p className="agotado-texto">Agotado</p>
                )}
                {t.disponible && t.libres !== null && t.libres <= 50 && (
                  <p className="quedan">Quedan {t.libres}</p>
                )}
              </div>
            </div>
          );
        })}
        <p className="nota">Máximo {maximo} boletos por compra.</p>
      </fieldset>

      {asistentes.length > 0 && (
        <fieldset>
          <legend>2. ¿A nombre de quién va cada boleto?</legend>
          <p className="nota">Cada boleto lleva su propio código y queda a nombre de esa persona.</p>
          {asistentes.map((t, i) => (
            <label key={t.clave} className="campo">
              <span>
                Boleto {i + 1} · {t.nombre}
              </span>
              <input
                name="asistente-nombre"
                autoComplete={i === 0 ? "name" : "off"}
                required
                maxLength={80}
                value={nombres[t.clave] ?? ""}
                onChange={(e) => setNombres((ns) => ({ ...ns, [t.clave]: e.target.value }))}
                placeholder="Nombre completo"
              />
            </label>
          ))}
          {estado.errores.boletos && <p className="error">{estado.errores.boletos}</p>}
        </fieldset>
      )}

      {asistentes.length > 0 && (
        <fieldset>
          <legend>3. Tus datos para contactarte</legend>
          <label className="campo">
            <span>Tu nombre</span>
            <input
              name="nombre"
              autoComplete="name"
              required
              maxLength={80}
              value={comprador.nombre}
              onChange={(e) => setComprador({ ...comprador, nombre: e.target.value })}
            />
            {estado.errores.nombre && <em className="error">{estado.errores.nombre}</em>}
          </label>
          <label className="campo">
            <span>WhatsApp</span>
            <input
              name="telefono"
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              required
              maxLength={20}
              placeholder="614 123 4567"
              value={comprador.telefono}
              onChange={(e) => setComprador({ ...comprador, telefono: e.target.value })}
            />
            {estado.errores.telefono && <em className="error">{estado.errores.telefono}</em>}
          </label>
          <label className="campo">
            <span>
              Correo <small>(opcional)</small>
            </span>
            <input
              name="correo"
              type="email"
              inputMode="email"
              autoComplete="email"
              maxLength={120}
              value={comprador.correo}
              onChange={(e) => setComprador({ ...comprador, correo: e.target.value })}
            />
            {estado.errores.correo && <em className="error">{estado.errores.correo}</em>}
          </label>
          <label className="trampa" aria-hidden="true">
            Sitio web
            <input name="sitio-web" tabIndex={-1} autoComplete="off" value={trampa} onChange={(e) => setTrampa(e.target.value)} />
          </label>
        </fieldset>
      )}

      {asistentes.length > 0 && (
        <div className="cierre">
          <p className="total">
            Total: <strong>{pesos(importe)}</strong>
            {hayCargo && <small> incluye cargos</small>}
          </p>
          {captcha && <Captcha sitio={captcha} onToken={setToken} reinicio={reinicio} />}
          {estado.mensaje && (
            <p className="error" role="alert">
              {estado.mensaje}
            </p>
          )}
          <button type="submit" className="boton" disabled={enviando || (Boolean(captcha) && !token)}>
            {enviando ? "Apartando…" : `Apartar ${total === 1 ? "mi boleto" : `${total} boletos`}`}
          </button>
          <p className="nota">
            Tus lugares quedan apartados mientras se confirma el pago. El código QR aparece en cuanto el pago
            se confirma.
          </p>
        </div>
      )}
    </form>
  );
}
