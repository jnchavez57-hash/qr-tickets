/* ============================================================
   PUBLICAR — `npm run publicar`
   ------------------------------------------------------------
   Hace en orden todo lo que pide el README, y se salta lo que ya
   está hecho, así que se puede correr cuantas veces haga falta:

   1. Revisa que haya sesión de Cloudflare (`npx wrangler login`).
   2. Crea la base D1 `boletos-demo` (cerca de México) si no
      existe, y pone su id en wrangler.jsonc.
   3. Construye, aplica las migraciones a la base remota y publica.
   4. Carga las llaves de firma SOLO si el Worker no las tiene
      (cambiarlas invalidaría todos los QR ya emitidos). Pide en la
      terminal los usuarios de /admin y /acceso que falten y genera
      sus contraseñas al azar: van directo a Cloudflare, se muestran
      una sola vez y no se guardan en ningún archivo.
   ============================================================ */

import { execFileSync, spawnSync } from "node:child_process";
import { generateKeyPairSync } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { generarContrasena } from "./contrasena.mjs";

const BASE = "boletos-demo";
const VACIO = "00000000-0000-0000-0000-000000000000";

const wrangler = (args, opciones = {}) =>
  execFileSync("npx", ["wrangler", ...args], { encoding: "utf8", stdio: ["pipe", "pipe", "pipe"], ...opciones });

function paso(texto) {
  console.log(`\n▶ ${texto}`);
}

/* 1. Sesión */
paso("Revisando la sesión de Cloudflare");
const quien = spawnSync("npx", ["wrangler", "whoami"], { encoding: "utf8" });
if (/not authenticated/i.test(quien.stdout + quien.stderr)) {
  console.log("No hay sesión. Corre primero:  npx wrangler login");
  process.exit(1);
}
console.log("Sesión activa.");

/* 2. Base D1 */
paso("Base de datos D1");
let config = readFileSync("wrangler.jsonc", "utf8");
if (config.includes(VACIO)) {
  const existentes = JSON.parse(wrangler(["d1", "list", "--json"]));
  let id = existentes.find((d) => d.name === BASE)?.uuid;
  if (!id) {
    const salida = wrangler(["d1", "create", BASE, "--location", "wnam"]);
    id = salida.match(/"database_id":\s*"([0-9a-f-]{36})"/)?.[1] ?? salida.match(/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/)?.[1];
    if (!id) {
      console.log("No pude leer el id de la base nueva. Esto respondió Cloudflare:\n" + salida);
      process.exit(1);
    }
    console.log(`Base creada: ${id}`);
  } else {
    console.log(`La base ya existía: ${id}`);
  }
  config = config.replace(VACIO, id);
  writeFileSync("wrangler.jsonc", config);
  console.log("Id guardado en wrangler.jsonc.");
} else {
  console.log("wrangler.jsonc ya tiene el id de la base.");
}

/* 3. Publicar primero: así el Worker ya existe cuando se le cargan
   los secretos. Mientras no los tenga, falla cerrado (la venta no
   abre y /admin y /acceso responden 503). */
paso("Construyendo y publicando");
const pub = spawnSync("npm", ["run", "deploy"], { stdio: "inherit", env: { ...process.env, CI: "1" } });
if (pub.status !== 0) process.exit(pub.status ?? 1);

/* 4. Secretos. Cada `secret put` publica una versión nueva del Worker con el valor. */
paso("Secretos del Worker");
let existentes = [];
try {
  existentes = JSON.parse(wrangler(["secret", "list", "--format", "json"])).map((s) => s.name);
} catch {
  /* El Worker todavía no existe: no tiene ningún secreto. */
}
const poner = (nombre, valor) => wrangler(["secret", "put", nombre], { input: valor });

if (!existentes.includes("BOLETOS_LLAVE_PRIVADA") || !existentes.includes("BOLETOS_LLAVE_PUBLICA")) {
  const jwk = generateKeyPairSync("ed25519").privateKey.export({ format: "jwk" });
  poner("BOLETOS_LLAVE_PRIVADA", jwk.d);
  poner("BOLETOS_LLAVE_PUBLICA", jwk.x);
  console.log("Llaves de firma nuevas cargadas.");
} else {
  console.log("Las llaves de firma ya estaban: no se tocan.");
}

/* El usuario se escribe en la terminal; la contraseña se genera al
   azar (scripts/contrasena.mjs) y se muestra una sola vez. */
for (const nombre of ["ADMIN_USUARIO", "ADMIN_PASSWORD", "ACCESO_USUARIO", "ACCESO_PASSWORD"]) {
  if (existentes.includes(nombre)) {
    console.log(`${nombre} ya estaba.`);
    continue;
  }
  const que = nombre.startsWith("ADMIN") ? "la consola de organizadores (/admin)" : "el escáner de la puerta (/acceso)";
  if (nombre.endsWith("USUARIO")) {
    console.log(`\nEscribe el usuario de ${que} y presiona Enter:`);
    const r = spawnSync("npx", ["wrangler", "secret", "put", nombre], { stdio: "inherit" });
    if (r.status !== 0) process.exit(r.status ?? 1);
  } else {
    const contrasena = generarContrasena();
    poner(nombre, contrasena);
    console.log(`\nContraseña de ${que} (se muestra UNA sola vez, guárdala):\n  ${contrasena}`);
  }
}

paso("Listo");
console.log("Publicado. La dirección workers.dev aparece arriba, en la salida de wrangler deploy.");
