/* Lo que viaja entre el Worker y el navegador. Un solo lugar para
   que los dos lados no se desalineen. */

export type Veredicto = "adelante" | "ya-usado" | "todavia-no" | "cerrado" | "no-pagado" | "no-valido";

export type Resultado = {
  veredicto: Veredicto;
  folio?: string;
  nombre?: string;
  tipo?: string;
  tipoNombre?: string;
  /** Para "ya-usado": cuándo entró. Para "todavia-no": desde cuándo. ISO. */
  hora?: string;
  puerta?: string;
  /** Para "no-pagado": pendiente o cancelada. */
  estado?: string;
};

export type TipoPublico = {
  id: string;
  nombre: string;
  descripcion: string;
  precio: number;
  cargo: number;
  /** null = sin tope. */
  libres: number | null;
  disponible: boolean;
  entraDesde: number;
};

export type EstadoCompra = "pendiente" | "pagada" | "cancelada";

export type BoletoDeCompra = {
  id: string;
  folio: string;
  tipo: string;
  tipoNombre: string;
  nombre: string;
  entraDesde: number;
  /** Solo si la compra está pagada: el texto firmado del QR. */
  codigo?: string;
  entro?: number | null;
};

export type CompraPublica = {
  estado: EstadoCompra;
  total: number;
  vence: number | null;
  boletos: BoletoDeCompra[];
};

export type CampoCompra = "nombre" | "telefono" | "correo" | "boletos";

export type SolicitudCompra = {
  nombre: string;
  telefono: string;
  correo: string;
  asistentes: { tipo: string; nombre: string }[];
  /** Trampa para robots: siempre vacío en una persona. */
  sitioWeb?: string;
  /** Token de Cloudflare Turnstile, si el captcha está activo. */
  captcha?: string;
};

export type RespuestaTipos = {
  abierta: boolean;
  tipos: TipoPublico[];
  /** Llave pública de Turnstile si el captcha está activo; null si no. */
  captcha?: string | null;
};

export type RespuestaCompra =
  | { ok: true; llave: string }
  | { ok: false; mensaje: string; errores?: Partial<Record<CampoCompra, string>> };

/* Lista para el modo sin señal. */
export type BoletoLista = { f: string; n: string; t: string; e: 0 | 1; x?: string };
export type ListaAcceso = {
  /** Hora del servidor, para que el teléfono corrija su reloj. */
  ahora: number;
  /** true: reemplaza todo. false: solo cambios desde `desde`. */
  completa: boolean;
  tipos: { id: string; nombre: string; entraDesde: number; cierra: number }[];
  boletos: BoletoLista[];
  /** Folios que entraron desde `desde` (solo en cambios). */
  entraron: string[];
  /** true: no es día de evento; la lista va vacía y el teléfono borra la suya. */
  fueraDeVentana?: boolean;
};

export type EntradaPendiente = { codigo?: string; folio?: string; puerta: string; hora: number };
export type ResultadoSincronizado = { veredicto: "registrada" | "repetida" | "choque"; motivo?: string };

/* Consola. */
export type FilaResumen = {
  id: string;
  nombre: string;
  precio: number;
  cargo: number;
  cupo: number | null;
  a_la_venta: number;
  entra_desde: number;
  cierra: number;
  pagados: number;
  pendientes: number;
  entraron: number;
  cobrado: number;
};

export type BoletoAdmin = {
  id: string;
  folio: string;
  tipo: string;
  tipo_nombre: string;
  nombre: string;
  entro: number | null;
  puerta: string | null;
};

export type CompraAdmin = {
  id: string;
  llave: string;
  nombre: string;
  telefono: string;
  correo: string;
  estado: EstadoCompra;
  total: number;
  metodo: string;
  referencia: string | null;
  origen: string;
  creada: number;
  pagada: number | null;
  vence: number | null;
  marcada_por: string | null;
  cancelada_por: string | null;
  boletos: BoletoAdmin[];
};

export type Movimiento = { id: number; hora: number; usuario: string; accion: string; detalle: string };

export type Choque = { id: number; folio: string; motivo: string; puerta: string; hora: number; detalle: string };

export type Importacion = {
  ok: boolean;
  mensaje: string;
  columnas: string[];
  renglones: number;
  compras: number;
  porTipo: Record<string, number>;
  errores: string[];
  /** Al importar por partes: compras de este tramo y si quedan más. */
  importados?: number;
  omitidos?: number;
  siguiente?: number | null;
};
