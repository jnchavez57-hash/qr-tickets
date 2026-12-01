/* ============================================================
   EL EVENTO
   ------------------------------------------------------------
   Todo lo que cambia de un evento a otro y no vive en la base:
   nombre, fecha en texto, prefijo del QR y textos fijos. Para
   reusar la app en otro evento se edita este archivo y la
   migración de `tipos`; el resto del código no sabe de qué
   evento se trata.
   ============================================================ */

export const EVENTO = {
  nombre: "Demo Fest",
  edicion: "Primera edición",
  fecha: "Sábado 14 de noviembre de 2026",
  horario: "4:00 pm a 12:00 de la noche",
  lugar: "Sede de ejemplo, Chihuahua",
  lema: "Tu boleto, en tu teléfono.",
  instagram: "demofest",
  descripcion:
    "Evento de ejemplo para mostrar el sistema de boletos: música, comida y expositores.",
  aviso: "El consumo de bebidas alcohólicas es exclusivo para mayores de 18 años.",
  /* Va dentro de cada QR y dentro de lo que se firma, así que un
     QR de otro evento nunca pasa en éste. Cambiarlo invalida todos
     los boletos ya emitidos: no se toca una vez abierta la venta. */
  prefijo: "DEMO1",
  zonaHoraria: "America/Chihuahua",
} as const;

/* Mientras no haya cobro en línea, la página de la compra dice esto
   en lugar del botón de pagar. */
export const INSTRUCCIONES_PAGO =
  "El equipo del festival te escribirá por WhatsApp con los datos para pagar. En cuanto se confirme el pago, tus boletos con su código QR aparecen en esta misma página.";

/* Una compra pendiente aparta lugar este tiempo. */
export const HORAS_PARA_PAGAR = 48;

/* Tope de boletos por compra. */
export const MAXIMO_POR_COMPRA = 6;
