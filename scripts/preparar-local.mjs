/* ============================================================
   DESARROLLO LOCAL — corre antes de `npm run dev`
   ------------------------------------------------------------
   Crea .dev.vars (ignorado por git) con valores SOLO de prueba,
   para que la app corra sin tocar Cloudflare:
   - llaves de firma nuevas
   - usuario y contraseña de /admin y /acceso
   - RELOJ_SIMULADO: la app cree que son las 4:30 pm del día del
     festival, para ensayar la puerta. Solo vale en localhost.
   Si .dev.vars ya existe, no lo toca.
   ============================================================ */
import { existsSync, writeFileSync } from "node:fs";
import { generateKeyPairSync } from "node:crypto";

if (!existsSync(".dev.vars")) {
  const jwk = generateKeyPairSync("ed25519").privateKey.export({ format: "jwk" });
  writeFileSync(
    ".dev.vars",
    [
      `BOLETOS_LLAVE_PRIVADA=${jwk.d}`,
      `BOLETOS_LLAVE_PUBLICA=${jwk.x}`,
      "ADMIN_USUARIO=admin",
      "ADMIN_PASSWORD=prueba-admin",
      "ACCESO_USUARIO=puerta",
      "ACCESO_PASSWORD=prueba-puerta",
      "RELOJ_SIMULADO=2026-11-14T16:30:00-06:00",
      "",
    ].join("\n"),
  );
  console.log("Creado .dev.vars con valores de prueba.");
}
