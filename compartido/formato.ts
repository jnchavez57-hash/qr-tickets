import { EVENTO } from "./evento";

/** $350, $1,250.50 */
export function pesos(centavos: number): string {
  const entero = centavos % 100 === 0;
  return (
    "$" +
    (centavos / 100).toLocaleString("es-MX", {
      minimumFractionDigits: entero ? 0 : 2,
      maximumFractionDigits: 2,
    })
  );
}

const reloj = new Intl.DateTimeFormat("es-MX", {
  timeZone: EVENTO.zonaHoraria,
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
});

const fechaYHora = new Intl.DateTimeFormat("es-MX", {
  timeZone: EVENTO.zonaHoraria,
  day: "numeric",
  month: "short",
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
});

/** 4:00 p.m. */
export function hora(fecha: Date | string | number): string {
  return reloj.format(new Date(fecha));
}

/** 14 nov, 4:00 p.m. */
export function fechaCorta(fecha: Date | string | number): string {
  return fechaYHora.format(new Date(fecha));
}

/** 10 dígitos de un teléfono mexicano, o "" si no lo es. */
export function diezDigitos(bruto: string): string {
  const d = bruto.replace(/\D/g, "");
  if (d.length === 10) return d;
  if (d.length === 12 && d.startsWith("52")) return d.slice(2);
  if (d.length === 13 && d.startsWith("521")) return d.slice(3);
  return "";
}
