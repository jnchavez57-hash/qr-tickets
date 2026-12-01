-- ============================================================
-- QUIÉN HIZO QUÉ EN LA CONSOLA
-- ------------------------------------------------------------
-- Cada organizador entra con su propio usuario. Se anota quién
-- marcó cada compra como pagada y, en `bitacora`, cada cambio
-- hecho desde la consola (pagos, cancelaciones, tipos, importación).
-- ============================================================

ALTER TABLE compras ADD COLUMN marcada_por TEXT;
ALTER TABLE compras ADD COLUMN cancelada_por TEXT;

CREATE TABLE bitacora (
  id      INTEGER PRIMARY KEY AUTOINCREMENT,
  hora    INTEGER NOT NULL,
  usuario TEXT NOT NULL,
  accion  TEXT NOT NULL,
  detalle TEXT NOT NULL DEFAULT ''
);
CREATE INDEX bitacora_hora ON bitacora (hora DESC);
