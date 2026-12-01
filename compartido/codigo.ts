/* ============================================================
   EL CONTENIDO DEL QR
   ------------------------------------------------------------
   <prefijo>.<folio>.<firma>

   - prefijo: el del evento (lib/evento.ts).
   - folio:   8 caracteres sin letras que se confundan (0/O, 1/I/L).
   - firma:   Ed25519 de "<prefijo>.<folio>", en base64url.

   Este archivo no importa nada de Node: lo usan el servidor y el
   escáner en el navegador. Firmar vive en lib/firma.ts (solo
   servidor); verificar sin señal, en el escáner con la llave
   pública.
   ============================================================ */

export const ALFABETO_FOLIO = "23456789ABCDEFGHJKMNPQRSTVWXYZ";
export const LARGO_FOLIO = 8;

export type CodigoLeido = { prefijo: string; folio: string; firma: string; mensaje: string };

/** Separa un QR propio en sus partes, o null si no tiene la forma. */
export function partirCodigo(texto: string, prefijo: string): CodigoLeido | null {
  const partes = texto.trim().split(".");
  if (partes.length !== 3) return null;
  const [p, folio, firma] = partes;
  if (p !== prefijo) return null;
  if (!folioValido(folio)) return null;
  if (!/^[A-Za-z0-9_-]{80,90}$/.test(firma)) return null;
  return { prefijo: p, folio, firma, mensaje: `${p}.${folio}` };
}

export function folioValido(folio: string): boolean {
  if (folio.length !== LARGO_FOLIO) return false;
  for (const c of folio) if (!ALFABETO_FOLIO.includes(c)) return false;
  return true;
}

/** Lo que el staff teclea a mano: sin espacios ni guiones, en mayúsculas. */
export function normalizarFolio(bruto: string): string {
  return bruto.toUpperCase().replace(/[^0-9A-Z]/g, "");
}

export function base64urlABytes(texto: string): Uint8Array {
  const base64 = texto.replace(/-/g, "+").replace(/_/g, "/");
  const relleno = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
  const binario = atob(relleno);
  const bytes = new Uint8Array(binario.length);
  for (let i = 0; i < binario.length; i++) bytes[i] = binario.charCodeAt(i);
  return bytes;
}
