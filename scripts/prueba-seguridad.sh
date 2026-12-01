#!/usr/bin/env bash
# ============================================================
# PRUEBAS DE SEGURIDAD — contra el servidor local (`npm run dev`)
# ------------------------------------------------------------
#   bash scripts/prueba-seguridad.sh [http://localhost:3002]
# Usa las credenciales de prueba de .dev.vars. Las compras mandan el
# token de prueba de Turnstile: con el captcha apagado se ignora, y
# con las llaves de prueba de Cloudflare (1x...AA) pasa. Cada caso imprime
# OK o FALLA; al final, el total. Sale con 1 si algo falla.
# ============================================================
set -u
BASE="${1:-http://localhost:3002}"
ADMIN="admin:prueba-admin"
PUERTA="puerta:prueba-puerta"
fallas=0

revisa() { # nombre esperado obtenido
  if [ "$2" = "$3" ]; then echo "OK    $1"; else echo "FALLA $1 (esperaba $2, llegó $3)"; fallas=$((fallas + 1)); fi
}
contiene() { # nombre texto aguja (sin distinguir mayúsculas: las cabeceras llegan en minúsculas)
  if printf '%s' "$2" | grep -qi -- "$3"; then echo "OK    $1"; else echo "FALLA $1 (no trae: $3)"; fallas=$((fallas + 1)); fi
}
no_contiene() {
  if printf '%s' "$2" | grep -q -- "$3"; then echo "FALLA $1 (trae: $3)"; fallas=$((fallas + 1)); else echo "OK    $1"; fi
}
codigo() { curl -s -o /dev/null -w "%{http_code}" "$@"; }

TIPO='{"id":"general","precio":25000,"cargo":0,"cupo":null,"aLaVenta":true,"entraDesde":1794693600000,"cierra":1794722400000}'

echo "== 1. CSRF: lo que cambia datos solo desde este sitio"
revisa "POST con text/plain (formulario de otro sitio) → 403" 403 \
  "$(codigo -u "$ADMIN" -H 'Content-Type: text/plain' -d "$TIPO" "$BASE/api/admin/tipo")"
revisa "POST sin Content-Type → 403" 403 \
  "$(codigo -u "$ADMIN" --data-binary "$TIPO" -H 'Content-Type:' "$BASE/api/admin/tipo")"
revisa "POST JSON con Origin de otro sitio → 403" 403 \
  "$(codigo -u "$ADMIN" -H 'Content-Type: application/json' -H 'Origin: https://malo.example' -d "$TIPO" "$BASE/api/admin/tipo")"
revisa "POST JSON con Sec-Fetch-Site: cross-site → 403" 403 \
  "$(codigo -u "$ADMIN" -H 'Content-Type: application/json' -H 'Sec-Fetch-Site: cross-site' -d "$TIPO" "$BASE/api/admin/tipo")"
revisa "Importar CSV desde otro sitio → 403" 403 \
  "$(codigo -u "$ADMIN" -H 'Content-Type: text/plain' -d '{"texto":"nombre,codigo\nX,ABC","confirmar":true}' "$BASE/api/admin/importar")"
revisa "Entrada en la puerta desde otro sitio → 403" 403 \
  "$(codigo -u "$PUERTA" -H 'Content-Type: text/plain' -d '{"folio":"23456789"}' "$BASE/api/acceso/entrada")"
revisa "POST legítimo de la consola (JSON, mismo origen) → 200" 200 \
  "$(codigo -u "$ADMIN" -H 'Content-Type: application/json' -H "Origin: $BASE" -H 'Sec-Fetch-Site: same-origin' -d "$TIPO" "$BASE/api/admin/tipo")"

echo "== 2. Fuerza bruta en las contraseñas"
IP="203.0.113.$((RANDOM % 200 + 20))"
for i in $(seq 1 10); do
  c=$(codigo -u "puerta:mala$i" -H "cf-connecting-ip: $IP" "$BASE/api/acceso/llave")
  [ "$c" = 401 ] || { echo "FALLA intento $i esperaba 401, llegó $c"; fallas=$((fallas + 1)); }
done
echo "OK    10 contraseñas equivocadas → 401"
revisa "Intento 11 → 429 (bloqueada)" 429 "$(codigo -u "puerta:mala11" -H "cf-connecting-ip: $IP" "$BASE/api/acceso/llave")"
revisa "Bloqueada aunque ahora atine → 429" 429 "$(codigo -u "$PUERTA" -H "cf-connecting-ip: $IP" "$BASE/api/acceso/llave")"
revisa "Otra IP con la contraseña buena → 200" 200 "$(codigo -u "$PUERTA" -H "cf-connecting-ip: 198.51.100.7" "$BASE/api/acceso/llave")"
revisa "Sin credenciales → 401 (pide usuario)" 401 "$(codigo "$BASE/api/admin/panel")"

echo "== 3. Acaparamiento de boletos"
TEL="614$(printf '%07d' $((RANDOM * 31 % 10000000)))"
COMPRA="{\"nombre\":\"Prueba Uno\",\"telefono\":\"$TEL\",\"correo\":\"\",\"asistentes\":[{\"tipo\":\"general\",\"nombre\":\"Prueba Uno\"}],\"captcha\":\"XXXX.DUMMY.TOKEN.XXXX\"}"
J=(-H 'Content-Type: application/json' -H "Origin: $BASE")
IPC="192.0.2.$((RANDOM % 200 + 20))"
r=$(curl -s "${J[@]}" -H "cf-connecting-ip: $IPC" -d "$COMPRA" "$BASE/api/comprar")
contiene "Primera compra con ese teléfono → ok" "$r" '"ok":true'
r=$(curl -s "${J[@]}" -H "cf-connecting-ip: 192.0.2.$((RANDOM % 200 + 20))" -d "$COMPRA" "$BASE/api/comprar")
contiene "Segunda compra pendiente con el mismo teléfono → rechazada" "$r" 'compra pendiente'
IPR="198.18.0.$((RANDOM % 200 + 20))"
for i in 1 2 3; do
  curl -s -o /dev/null "${J[@]}" -H "cf-connecting-ip: $IPR" \
    -d "{\"nombre\":\"Ritmo $i\",\"telefono\":\"61499$(printf '%05d' $((RANDOM)))\",\"correo\":\"\",\"asistentes\":[{\"tipo\":\"general\",\"nombre\":\"Ritmo $i\"}],\"captcha\":\"XXXX.DUMMY.TOKEN.XXXX\"}" \
    "$BASE/api/comprar"
done
r=$(curl -s "${J[@]}" -H "cf-connecting-ip: $IPR" -d "$COMPRA" "$BASE/api/comprar")
contiene "Cuarto intento en un minuto desde la misma IP → frenado" "$r" 'Demasiados intentos'

echo "== 4. Datos sensibles"
csv=$(curl -s -u "$ADMIN" "$BASE/api/admin/exportar")
no_contiene "El CSV ya no trae la liga secreta de la compra" "$csv" '/compra/'
no_contiene "El CSV ya no trae la columna Liga" "$(printf '%s' "$csv" | head -1)" 'Liga'
lista=$(curl -s -u "$PUERTA" -H "cf-connecting-ip: 198.51.100.8" "$BASE/api/acceso/lista?desde=0")
contiene "La lista de la puerta responde (dentro o fuera de la ventana del evento)" "$lista" '"completa":true'

echo "== 5. Cabeceras de seguridad"
h=$(curl -s -D - -o /dev/null -u "$ADMIN" "$BASE/admin")
contiene "/admin trae Content-Security-Policy" "$h" 'Content-Security-Policy'
contiene "/admin no se puede meter en un iframe" "$h" "frame-ancestors 'none'"
h=$(curl -s -D - -o /dev/null "$BASE/api/tipos")
contiene "La API trae nosniff" "$h" 'nosniff'
csp_pagina=$(curl -s -D - -o /dev/null "$BASE/" | grep -i '^content-security-policy:' | tr -d '\r' | cut -d' ' -f2-)
csp_worker=$(curl -s -D - -o /dev/null -u "$ADMIN" "$BASE/admin" | grep -i '^content-security-policy:' | tr -d '\r' | cut -d' ' -f2-)
revisa "La CSP de public/_headers es igual a la de worker/seguridad.ts" "$csp_worker" "$csp_pagina"

echo
if [ "$fallas" -eq 0 ]; then echo "Todo bien."; else echo "$fallas falla(s)."; exit 1; fi
