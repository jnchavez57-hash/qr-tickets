-- ============================================================
-- SEGURIDAD
-- ------------------------------------------------------------
-- * fallos_candado: contraseñas equivocadas en /admin y /acceso,
--   por dirección IP. Después de varios fallos seguidos, esa IP
--   espera antes de volver a intentar (contra fuerza bruta).
-- * intentos: el tope de ritmo del formulario ahora también cuenta
--   por día, así que necesita buscar rápido por origen y hora.
-- ============================================================

CREATE TABLE fallos_candado (
  id     INTEGER PRIMARY KEY AUTOINCREMENT,
  origen TEXT NOT NULL,
  rol    TEXT NOT NULL CHECK (rol IN ('admin', 'acceso')),
  hora   INTEGER NOT NULL
);
CREATE INDEX fallos_candado_origen ON fallos_candado (origen, rol, hora);
CREATE INDEX fallos_candado_hora ON fallos_candado (hora);

CREATE INDEX intentos_origen ON intentos (origen, hora);

-- Una compra pendiente por teléfono: se busca por teléfono y estado.
CREATE INDEX compras_telefono ON compras (telefono, estado);
