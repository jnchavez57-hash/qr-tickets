/* ============================================================
   ORGANIZADORES DE LA CONSOLA — `npm run organizador -- …`
   ------------------------------------------------------------
     npm run organizador -- agregar carlos   le genera una contraseña al azar
     npm run organizador -- quitar carlos    le quita el acceso (pide confirmar)
     npm run organizador -- lista            quiénes tienen acceso

   Cada contraseña vive como un secreto del Worker
   (ORGANIZADOR_<USUARIO>): se genera al azar, va directo a
   Cloudflare, se muestra una sola vez y no se guarda en ningún
   archivo. Volver a "agregar" a alguien que ya existe le cambia la
   contraseña.
   ============================================================ */

import { execFileSync, spawnSync } from "node:child_process";
import { generarContrasena } from "./contrasena.mjs";

const [accion, bruto] = process.argv.slice(2);
const usuario = (bruto ?? "").trim().toLowerCase();
const secreto = `ORGANIZADOR_${usuario.toUpperCase()}`;
const valido = /^[a-z0-9]{2,20}$/.test(usuario);

function lista() {
  const json = execFileSync("npx", ["wrangler", "secret", "list", "--format", "json"], { encoding: "utf8" });
  const nombres = JSON.parse(json).map((s) => s.name);
  const organizadores = nombres.filter((n) => n.startsWith("ORGANIZADOR_")).map((n) => n.slice(12).toLowerCase());
  console.log(organizadores.length ? `Organizadores: ${organizadores.join(", ")}` : "Todavía no hay organizadores con usuario propio.");
  if (nombres.includes("ADMIN_USUARIO")) console.log("Además sigue activa la clave compartida (ADMIN_USUARIO / ADMIN_PASSWORD).");
}

if (accion === "lista") {
  lista();
} else if (accion === "agregar" && valido) {
  /* La contraseña se genera al azar: una inventada a mano suele ser corta. */
  const contrasena = generarContrasena();
  const r = spawnSync("npx", ["wrangler", "secret", "put", secreto], { input: contrasena, stdio: ["pipe", "inherit", "inherit"] });
  if (r.status === 0) {
    console.log(`Listo: "${usuario}" ya puede entrar a /admin con esta contraseña (se muestra UNA sola vez, entrégala en privado):\n  ${contrasena}`);
  }
  process.exit(r.status ?? 1);
} else if (accion === "quitar" && valido) {
  const r = spawnSync("npx", ["wrangler", "secret", "delete", secreto], { stdio: "inherit" });
  if (r.status === 0) console.log(`Listo: "${usuario}" ya no puede entrar a /admin.`);
  process.exit(r.status ?? 1);
} else {
  console.log(`Uso:
  npm run organizador -- agregar <usuario>
  npm run organizador -- quitar <usuario>
  npm run organizador -- lista
El usuario va en minúsculas, sin acentos ni espacios, de 2 a 20 letras o números (por ejemplo: carlos, karla2).`);
  process.exit(accion ? 1 : 0);
}
