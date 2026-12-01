/* Genera el par de llaves Ed25519 para firmar los boletos y las
   carga como secretos del Worker publicado. Se corre UNA vez por
   evento: cambiar la llave invalida todos los QR ya emitidos.
   Nunca imprime la llave privada. */
import { generateKeyPairSync } from "node:crypto";
import { execFileSync } from "node:child_process";

const jwk = generateKeyPairSync("ed25519").privateKey.export({ format: "jwk" });
for (const [nombre, valor] of [["BOLETOS_LLAVE_PRIVADA", jwk.d], ["BOLETOS_LLAVE_PUBLICA", jwk.x]]) {
  execFileSync("npx", ["wrangler", "secret", "put", nombre], { input: valor, stdio: ["pipe", "inherit", "inherit"] });
}
console.log("Llaves cargadas en el Worker.");
