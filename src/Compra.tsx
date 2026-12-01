/* ============================================================
   LA COMPRA — LO QUE EL COMPRADOR ENSEÑA EN LA PUERTA
   ------------------------------------------------------------
   La llave de la URL es la única credencial: quien la tiene ve
   los boletos. El sitio manda Referrer-Policy: no-referrer
   (public/_headers) para que no se filtre a otros sitios.

   El texto firmado del QR solo llega si la compra está pagada; el
   dibujo del QR se hace aquí, en el teléfono, para no gastar CPU
   del Worker.
   ============================================================ */

import { useEffect, useState } from "react";
import QRCode from "qrcode";
import type { BoletoDeCompra, CompraPublica } from "../compartido/api";
import { EVENTO, INSTRUCCIONES_PAGO } from "../compartido/evento";
import { fechaCorta, hora, pesos } from "../compartido/formato";
import Marca from "./Marca";

function Qr({ texto, folio }: { texto: string; folio: string }) {
  const [svg, setSvg] = useState("");
  useEffect(() => {
    QRCode.toString(texto, { type: "svg", errorCorrectionLevel: "M", margin: 2, color: { dark: "#000000", light: "#ffffff" } }).then(setSvg);
  }, [texto]);
  /* El SVG lo genera la librería a partir de nuestro propio código firmado. */
  return <div className="qr" role="img" aria-label={`Código QR del boleto ${folio}`} dangerouslySetInnerHTML={{ __html: svg }} />;
}

function Boleto({ b, pagada }: { b: BoletoDeCompra; pagada: boolean }) {
  return (
    <li className={`boleto boleto-${b.tipo}`}>
      <div className="boleto-cabeza">
        <span className="boleto-tipo">{b.tipoNombre}</span>
        <span className="boleto-folio">{b.folio}</span>
      </div>
      <p className="boleto-nombre">{b.nombre}</p>
      {!pagada && <p className="boleto-espera">El código aparece al confirmarse el pago.</p>}
      {pagada && b.entro && <p className="boleto-usado">Ya se usó para entrar a las {hora(b.entro)}</p>}
      {pagada && b.codigo && (
        <>
          <Qr texto={b.codigo} folio={b.folio} />
          <p className="boleto-entra">Entrada desde las {hora(b.entraDesde)}</p>
        </>
      )}
    </li>
  );
}

export default function Compra({ llave }: { llave: string }) {
  const [compra, setCompra] = useState<CompraPublica | null | "no-existe" | "error">(null);

  useEffect(() => {
    document.querySelector('meta[name="robots"]') ??
      document.head.append(Object.assign(document.createElement("meta"), { name: "robots", content: "noindex, nofollow" }));
    document.title = `Tus boletos · ${EVENTO.nombre}`;
    fetch(`/api/compra/${llave}`, { cache: "no-store" })
      .then(async (r) => (r.status === 404 ? "no-existe" : r.ok ? ((await r.json()) as CompraPublica) : "error"))
      .then(setCompra)
      .catch(() => setCompra("error"));
  }, [llave]);

  const pagada = typeof compra === "object" && compra?.estado === "pagada";

  return (
    <main className="compra">
      <header className="cabeza-compra">
        <Marca chica />
        <p className="cuando">
          {EVENTO.fecha} · {EVENTO.horario}
          <br />
          {EVENTO.lugar}
        </p>
      </header>

      {compra === null && <p className="nota estado">Cargando tus boletos…</p>}
      {compra === "error" && (
        <section className="estado estado-cancelada">
          <h2>No pudimos cargar tus boletos</h2>
          <p>Revisa tu conexión y vuelve a abrir esta página.</p>
        </section>
      )}
      {compra === "no-existe" && (
        <section className="estado estado-cancelada">
          <h2>No encontramos esta compra</h2>
          <p>Revisa que la liga esté completa.</p>
        </section>
      )}

      {typeof compra === "object" && compra && (
        <>
          {compra.estado === "pendiente" && (
            <section className="estado estado-pendiente">
              <h2>Tus lugares están apartados</h2>
              <p>{INSTRUCCIONES_PAGO}</p>
              <p>
                Total a pagar: <strong>{pesos(compra.total)}</strong>
                {compra.vence && <> · Apartado hasta el {fechaCorta(compra.vence)}</>}
              </p>
              <p className="nota">Guarda esta página en tus favoritos: aquí aparecerán tus boletos.</p>
            </section>
          )}
          {compra.estado === "cancelada" && (
            <section className="estado estado-cancelada">
              <h2>Esta compra se canceló</h2>
              <p>Si crees que es un error, escríbele al equipo del festival.</p>
            </section>
          )}
          {pagada && (
            <section className="estado estado-pagada">
              <h2>{compra.boletos.length === 1 ? "Tu boleto" : `Tus ${compra.boletos.length} boletos`}</h2>
              <p>
                Enseña cada código en la entrada, con el brillo de la pantalla alto. Cada uno es de un solo uso y no permite
                reingreso. Puedes tomar captura de pantalla.
              </p>
            </section>
          )}
          <ol className="boletos">
            {compra.boletos.map((b) => (
              <Boleto key={b.id} b={b} pagada={pagada} />
            ))}
          </ol>
        </>
      )}
    </main>
  );
}
