/* ============================================================
   FIRMA DE LOS BOLETOS — SOLO EN EL WORKER
   ------------------------------------------------------------
   Ed25519 con Web Crypto. La llave privada vive solo en los
   secretos del Worker (BOLETOS_LLAVE_PRIVADA, 32 bytes en
   base64url); la pública (BOLETOS_LLAVE_PUBLICA) además viaja al
   escáner para verificar sin señal. `npm run llaves` genera el par.

   La base no guarda ningún secreto por boleto: el QR se vuelve a
   generar a partir del folio, y nadie sin la llave privada puede
   fabricar uno que pase.
   ============================================================ */

import { ALFABETO_FOLIO, LARGO_FOLIO, base64urlABytes, partirCodigo } from "../compartido/codigo";
import { EVENTO } from "../compartido/evento";
import type { Entorno } from "./entorno";

let cache: { privada: CryptoKey; publica: CryptoKey; x: string } | null = null;

async function llaves(env: Entorno): Promise<{ privada: CryptoKey; publica: CryptoKey } | null> {
  const d = env.BOLETOS_LLAVE_PRIVADA;
  const x = env.BOLETOS_LLAVE_PUBLICA;
  if (!d || !x) return null;
  if (cache && cache.x === x) return cache;
  try {
    const privada = await crypto.subtle.importKey("jwk", { kty: "OKP", crv: "Ed25519", d, x }, { name: "Ed25519" }, false, ["sign"]);
    const publica = await crypto.subtle.importKey("raw", base64urlABytes(x), { name: "Ed25519" }, false, ["verify"]);
    /* Si la pública no corresponde a la privada, todo QR saldría
       "no válido" en la puerta. Mejor fallar aquí. */
    const prueba = new TextEncoder().encode("prueba");
    const firma = await crypto.subtle.sign({ name: "Ed25519" }, privada, prueba);
    if (!(await crypto.subtle.verify({ name: "Ed25519" }, publica, firma, prueba))) {
      console.error("[firma] BOLETOS_LLAVE_PUBLICA no corresponde a BOLETOS_LLAVE_PRIVADA");
      return null;
    }
    cache = { privada, publica, x };
    return cache;
  } catch (error) {
    console.error("[firma] llaves inválidas:", error);
    return null;
  }
}

export async function hayLlaves(env: Entorno): Promise<boolean> {
  return (await llaves(env)) !== null;
}

function aBase64url(bytes: ArrayBuffer): string {
  let binario = "";
  for (const b of new Uint8Array(bytes)) binario += String.fromCharCode(b);
  return btoa(binario).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** El texto completo del QR de un folio. */
export async function codigoDe(env: Entorno, folio: string): Promise<string> {
  const par = await llaves(env);
  if (!par) throw new Error("Faltan las llaves de firma.");
  const mensaje = `${EVENTO.prefijo}.${folio}`;
  const firma = await crypto.subtle.sign({ name: "Ed25519" }, par.privada, new TextEncoder().encode(mensaje));
  return `${mensaje}.${aBase64url(firma)}`;
}

/** El folio de un QR legítimo de este evento, o null. */
export async function verificarCodigo(env: Entorno, texto: string): Promise<string | null> {
  const par = await llaves(env);
  if (!par) return null;
  const leido = partirCodigo(texto, EVENTO.prefijo);
  if (!leido) return null;
  try {
    const ok = await crypto.subtle.verify(
      { name: "Ed25519" },
      par.publica,
      base64urlABytes(leido.firma),
      new TextEncoder().encode(leido.mensaje),
    );
    return ok ? leido.folio : null;
  } catch {
    return null;
  }
}

/** Folio al azar, sin sesgo (descarta los bytes que no caben parejo). */
export function folioNuevo(): string {
  const n = ALFABETO_FOLIO.length;
  const tope = 256 - (256 % n);
  let folio = "";
  while (folio.length < LARGO_FOLIO) {
    for (const b of crypto.getRandomValues(new Uint8Array(16))) {
      if (b < tope && folio.length < LARGO_FOLIO) folio += ALFABETO_FOLIO[b % n];
    }
  }
  return folio;
}

/** Secreto al azar en base64url (llave de la compra). */
export function secreto(bytes = 18): string {
  return aBase64url(crypto.getRandomValues(new Uint8Array(bytes)).buffer as ArrayBuffer);
}
