/* ============================================================
   PORTADA: EL FESTIVAL Y LA VENTA
   ------------------------------------------------------------
   Precio, cargo y lugares salen de la API en cada visita. Si no
   hay llaves de firma, no se vende nada (falla cerrado): no se
   aparta un lugar que luego no pueda volverse boleto.
   ============================================================ */

import { useEffect, useState } from "react";
import type { RespuestaTipos, TipoPublico } from "../compartido/api";
import { EVENTO, MAXIMO_POR_COMPRA } from "../compartido/evento";
import Formulario from "./Formulario";
import Marca from "./Marca";

export default function Portada() {
  const [tipos, setTipos] = useState<TipoPublico[] | null | "error">(null);
  const [captcha, setCaptcha] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/tipos")
      .then((r) => r.json() as Promise<RespuestaTipos>)
      .then((d) => {
        setCaptcha(d.captcha ?? null);
        setTipos(d.abierta ? d.tipos : "error");
      })
      .catch(() => setTipos("error"));
  }, []);

  return (
    <main className="portada">
      <header className="portada-hero">
        <div className="hero-contenido">
          <Marca />
        </div>
      </header>

      <div className="franja">
        <p className="edicion">✦ {EVENTO.edicion} ✦</p>
        <p className="hero-lema">{EVENTO.lema}</p>
        <p className="cuando">
          {EVENTO.fecha}
          <br />
          {EVENTO.horario}
          <br />
          {EVENTO.lugar}
        </p>
        <p className="lema">{EVENTO.descripcion}</p>
      </div>

      <section className="venta" aria-labelledby="titulo-venta">
        <h2 id="titulo-venta">Boletos</h2>
        {tipos === null && <p className="nota">Cargando boletos…</p>}
        {tipos === "error" && <p className="aviso">La venta en línea abre muy pronto. Vuelve en unas horas.</p>}
        {Array.isArray(tipos) && <Formulario tipos={tipos} maximo={MAXIMO_POR_COMPRA} captcha={captcha} />}
      </section>

      <footer className="pie">
        <p>{EVENTO.aviso}</p>
        <p>Cada boleto es de un solo uso y no permite reingreso.</p>
        <p>
          <a href={`https://www.instagram.com/${EVENTO.instagram}/`} target="_blank" rel="noreferrer">
            @{EVENTO.instagram}
          </a>
        </p>
      </footer>
    </main>
  );
}
