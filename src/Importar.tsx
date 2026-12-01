/* Importar el export de StarTickets. Primero una vista previa; al
   confirmar, se manda el archivo por tramos (el plan gratis de
   Cloudflare permite pocas consultas por petición) hasta terminar. */

import { useState } from "react";
import type { Importacion } from "../compartido/api";

async function pedir(texto: string, confirmar: boolean, desde: number): Promise<Importacion> {
  const res = await fetch("/api/admin/importar", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ texto, confirmar, desde }),
  });
  return (await res.json()) as Importacion;
}

export default function Importar({ alTerminar }: { alTerminar: (aviso: string) => void }) {
  const [texto, setTexto] = useState("");
  const [vista, setVista] = useState<Importacion | null>(null);
  const [avance, setAvance] = useState("");
  const [ocupado, setOcupado] = useState(false);

  const revisar = async () => {
    if (!texto) return;
    setOcupado(true);
    setAvance("");
    try {
      setVista(await pedir(texto, false, 0));
    } catch {
      setVista({ ok: false, mensaje: "Sin conexión. Intenta de nuevo.", columnas: [], renglones: 0, compras: 0, porTipo: {}, errores: [] });
    }
    setOcupado(false);
  };

  const importar = async () => {
    setOcupado(true);
    let desde: number | null = 0;
    let importados = 0;
    let omitidos = 0;
    while (desde !== null) {
      setAvance(`Importando… ${importados} boletos hasta ahora.`);
      let r: Importacion;
      try {
        r = await pedir(texto, true, desde);
      } catch {
        setAvance(`Se cortó la conexión después de ${importados} boletos. Vuelve a importar: lo ya importado se omite.`);
        setOcupado(false);
        return;
      }
      if (!r.ok) {
        setAvance(`${r.mensaje} Importados antes del error: ${importados}.`);
        setOcupado(false);
        return;
      }
      importados += r.importados ?? 0;
      omitidos += r.omitidos ?? 0;
      desde = r.siguiente ?? null;
    }
    setOcupado(false);
    setVista(null);
    setAvance("");
    alTerminar(`Importación terminada: ${importados} boletos nuevos${omitidos ? `, ${omitidos} ya estaban` : ""}.`);
  };

  return (
    <div className="importar">
      <label className="campo">
        <span>Archivo de StarTickets (CSV; si viene en Excel, guárdalo como CSV)</span>
        <input
          type="file"
          accept=".csv,text/csv"
          onChange={async (e) => {
            const archivo = e.target.files?.[0];
            setVista(null);
            setTexto(archivo && archivo.size <= 5_000_000 ? await archivo.text() : "");
          }}
        />
      </label>
      <button className="boton boton-chico" disabled={!texto || ocupado} onClick={revisar}>
        Vista previa
      </button>

      {vista && (
        <div className={vista.ok ? "resultado" : "resultado resultado-error"} role="status">
          <p>
            <strong>{vista.mensaje}</strong>
          </p>
          {vista.renglones > 0 && (
            <ul>
              <li>
                {vista.renglones} boletos en {vista.compras} compras
              </li>
              {Object.entries(vista.porTipo).map(([tipo, n]) => (
                <li key={tipo}>
                  {tipo}: {n}
                </li>
              ))}
              {vista.columnas.length > 0 && <li>Columnas reconocidas: {vista.columnas.join(" · ")}</li>}
            </ul>
          )}
          {vista.errores.length > 0 && (
            <ul className="errores">
              {vista.errores.slice(0, 20).map((e) => (
                <li key={e}>{e}</li>
              ))}
              {vista.errores.length > 20 && <li>…y {vista.errores.length - 20} más.</li>}
            </ul>
          )}
          {vista.ok && vista.renglones > 0 && (
            <button className="boton boton-chico" disabled={ocupado} onClick={importar}>
              Importar {vista.renglones} boletos
            </button>
          )}
        </div>
      )}
      {avance && <p className="nota">{avance}</p>}
    </div>
  );
}
