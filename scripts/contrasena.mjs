/* Contraseñas al azar para /admin y /acceso: 24 caracteres
   base64url (144 bits). Una contraseña inventada a mano suele ser
   corta y se adivina; esta no. Se imprime UNA vez en la terminal
   para entregarla en persona o por un canal privado. */
import { randomBytes } from "node:crypto";

export const generarContrasena = () => randomBytes(18).toString("base64url");
