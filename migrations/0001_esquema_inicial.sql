-- ============================================================
-- BOLETOS: ESQUEMA INICIAL (Cloudflare D1, SQLite)
-- ------------------------------------------------------------
-- Dinero en centavos. Horas en milisegundos desde 1970 (UTC);
-- el festival es en Chihuahua, UTC-6 todo el año.
--
-- Dos reglas viven en la base y no en el código:
--  * Un solo uso: `entradas.boleto` es llave primaria. Dos puertas
--    con el mismo QR al mismo tiempo dan una entrada y un rechazo.
--  * Sin sobreventa: el disparador `boletos_cupo` aborta la compra
--    entera si un tipo ya no tiene lugar. D1 ejecuta cada lote como
--    una transacción, una a la vez, así que nadie se cuela en medio.
-- ============================================================

CREATE TABLE tipos (
  id          TEXT PRIMARY KEY,
  nombre      TEXT NOT NULL,
  descripcion TEXT NOT NULL DEFAULT '',
  precio      INTEGER NOT NULL CHECK (precio >= 0),
  cargo       INTEGER NOT NULL DEFAULT 0 CHECK (cargo >= 0),
  -- NULL = sin tope.
  cupo        INTEGER CHECK (cupo IS NULL OR cupo >= 0),
  entra_desde INTEGER NOT NULL,
  cierra      INTEGER NOT NULL,
  -- Si se vende en el sitio. No afecta la entrada de quien ya compró.
  a_la_venta  INTEGER NOT NULL DEFAULT 1,
  orden       INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE compras (
  id         TEXT PRIMARY KEY,
  -- Secreto de la página del comprador (/compra/<llave>).
  llave      TEXT NOT NULL UNIQUE,
  nombre     TEXT NOT NULL,
  telefono   TEXT NOT NULL DEFAULT '',
  correo     TEXT NOT NULL DEFAULT '',
  estado     TEXT NOT NULL DEFAULT 'pendiente'
             CHECK (estado IN ('pendiente', 'pagada', 'cancelada')),
  total      INTEGER NOT NULL DEFAULT 0,
  metodo     TEXT NOT NULL DEFAULT '',
  -- Referencia del pago. Única: el mismo pago no paga dos compras.
  referencia TEXT UNIQUE,
  origen     TEXT NOT NULL DEFAULT 'sitio'
             CHECK (origen IN ('sitio', 'startickets', 'cortesia')),
  nota       TEXT NOT NULL DEFAULT '',
  creada     INTEGER NOT NULL,
  pagada     INTEGER,
  -- Una compra pendiente deja de apartar cupo a esta hora.
  vence      INTEGER
);
CREATE INDEX compras_estado ON compras (estado, creada DESC);
CREATE INDEX compras_pagada ON compras (pagada);

CREATE TABLE boletos (
  id             TEXT PRIMARY KEY,
  compra         TEXT NOT NULL REFERENCES compras (id),
  -- Lo que va firmado dentro del QR. Corto para dictarlo en la puerta.
  folio          TEXT NOT NULL UNIQUE,
  tipo           TEXT NOT NULL REFERENCES tipos (id),
  nombre         TEXT NOT NULL,
  precio         INTEGER NOT NULL DEFAULT 0,
  cargo          INTEGER NOT NULL DEFAULT 0,
  -- Código del boleto original de StarTickets, si se importó, y su
  -- SHA-256 (lo único que viaja a los teléfonos del staff).
  codigo_externo TEXT UNIQUE,
  codigo_hash    TEXT
);
CREATE INDEX boletos_compra ON boletos (compra);
CREATE INDEX boletos_tipo ON boletos (tipo);

CREATE TABLE entradas (
  boleto     TEXT PRIMARY KEY REFERENCES boletos (id),
  puerta     TEXT NOT NULL,
  -- Hora en que pasó la persona (la del teléfono si no había señal).
  hora       INTEGER NOT NULL,
  modo       TEXT NOT NULL CHECK (modo IN ('linea', 'sin-senal')),
  registrada INTEGER NOT NULL
);
CREATE INDEX entradas_registrada ON entradas (registrada);

-- Lo que un teléfono sin señal dejó pasar y al sincronizar no cuadró.
CREATE TABLE choques (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  folio      TEXT NOT NULL,
  motivo     TEXT NOT NULL CHECK (motivo IN ('doble', 'no-pagado', 'no-valido')),
  puerta     TEXT NOT NULL,
  hora       INTEGER NOT NULL,
  detalle    TEXT NOT NULL DEFAULT '',
  registrado INTEGER NOT NULL
);

-- Tope de ritmo del formulario público.
CREATE TABLE intentos (
  id     INTEGER PRIMARY KEY AUTOINCREMENT,
  origen TEXT NOT NULL,
  hora   INTEGER NOT NULL
);
CREATE INDEX intentos_hora ON intentos (hora);

-- Sin sobreventa en lo que se vende en el sitio. Cuenta pagados más
-- apartados vigentes del mismo tipo, incluidos los boletos que esta
-- misma compra ya insertó en su lote. Lo importado de StarTickets
-- no pasa por aquí: ya está vendido.
CREATE TRIGGER boletos_cupo BEFORE INSERT ON boletos
WHEN (SELECT origen FROM compras WHERE id = NEW.compra) = 'sitio'
 AND (SELECT cupo FROM tipos WHERE id = NEW.tipo) IS NOT NULL
 AND (SELECT count(*) FROM boletos b JOIN compras c ON c.id = b.compra
       WHERE b.tipo = NEW.tipo
         AND (c.estado = 'pagada'
              OR (c.estado = 'pendiente' AND c.vence > CAST(strftime('%s', 'now') AS INTEGER) * 1000)))
     >= (SELECT cupo FROM tipos WHERE id = NEW.tipo)
BEGIN
  SELECT RAISE(ABORT, 'agotado');
END;

-- Evento de ejemplo (Demo Fest), sábado 14 de noviembre de 2026, 4:00 pm a 12:00.
-- General entra 16:00 (1794693600000), VIP 15:30 (1794691800000), cierra 00:00 (1794722400000).
-- Cupo y cargo por definir con los organizadores; se editan desde /admin.
INSERT INTO tipos (id, nombre, descripcion, precio, cargo, cupo, entra_desde, cierra, orden) VALUES
  ('general', 'Acceso General',
   'Entrada al evento, expositores, área de comida y concierto.',
   25000, 0, NULL, 1794693600000, 1794722400000, 1),
  ('vip', 'Acceso VIP',
   'Todo lo de General, más entrada prioritaria 30 minutos antes y área VIP.',
   45000, 0, NULL, 1794691800000, 1794722400000, 2);
