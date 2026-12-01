/* CSV a mano, sin dependencias. Leer viene de lib/hoja.ts de la
   revista, con el separador como parámetro: los exports de Excel
   en español suelen venir con punto y coma. */

export function parseCSV(texto: string, separador = ","): string[][] {
  const filas: string[][] = [];
  let campo = "";
  let fila: string[] = [];
  let comillas = false;

  for (let i = 0; i < texto.length; i++) {
    const c = texto[i];
    if (comillas) {
      if (c === '"') {
        if (texto[i + 1] === '"') {
          campo += '"';
          i++;
        } else comillas = false;
      } else campo += c;
    } else if (c === '"') comillas = true;
    else if (c === separador) {
      fila.push(campo);
      campo = "";
    } else if (c === "\n") {
      fila.push(campo);
      filas.push(fila);
      fila = [];
      campo = "";
    } else if (c !== "\r") campo += c;
  }
  if (campo || fila.length) {
    fila.push(campo);
    filas.push(fila);
  }
  return filas.filter((f) => f.some((c) => c.trim() !== ""));
}

/** Coma, punto y coma o tabulador: el que más aparezca en la primera línea. */
export function adivinarSeparador(texto: string): string {
  const primera = texto.split("\n", 1)[0] ?? "";
  const cuenta = (s: string) => primera.split(s).length - 1;
  return [",", ";", "\t"].sort((a, b) => cuenta(b) - cuenta(a))[0];
}

function celda(valor: unknown): string {
  const s = valor instanceof Date ? valor.toISOString() : String(valor ?? "");
  /* Una celda que empieza con = + - @ la ejecuta Excel como fórmula. */
  const segura = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return /[",\n\r]/.test(segura) ? `"${segura.replace(/"/g, '""')}"` : segura;
}

/** CSV con BOM para que Excel respete los acentos. */
export function aCSV(encabezados: string[], filas: unknown[][]): string {
  return "﻿" + [encabezados, ...filas].map((f) => f.map(celda).join(",")).join("\r\n") + "\r\n";
}
