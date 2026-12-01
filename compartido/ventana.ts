/* ============================================================
   VENTANA DE LA LISTA DE LA PUERTA
   ------------------------------------------------------------
   La lista sin señal lleva nombres y folios de todos los boletos
   pagados. Solo se entrega (y solo se guarda en los teléfonos)
   alrededor del evento: desde un día antes de la primera entrada
   hasta seis horas después del último cierre. Fuera de eso el
   servidor la manda vacía y el escáner borra su copia.
   Lo usan el Worker y el escáner.
   ============================================================ */

export const LISTA_ANTES = 24 * 3600_000;
export const LISTA_DESPUES = 6 * 3600_000;

type ConHorario = { entraDesde: number; cierra: number };

/** [desde, hasta] en ms, o null si no hay tipos de boleto. */
export function ventanaDeLista(tipos: ConHorario[]): { desde: number; hasta: number } | null {
  if (tipos.length === 0) return null;
  const desde = Math.min(...tipos.map((t) => t.entraDesde)) - LISTA_ANTES;
  const hasta = Math.max(...tipos.map((t) => t.cierra)) + LISTA_DESPUES;
  return { desde, hasta };
}

export function dentroDeVentana(tipos: ConHorario[], momento: number): boolean {
  const v = ventanaDeLista(tipos);
  return v !== null && momento >= v.desde && momento <= v.hasta;
}
