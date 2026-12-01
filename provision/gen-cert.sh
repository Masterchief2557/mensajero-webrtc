#!/usr/bin/env bash
# Genera una CA local y un certificado de servidor con SAN para ambos nodos.
# Uso: gen-cert.sh <carpeta_destino>   (idempotente: no regenera si ya existen)
set -euo pipefail
DEST="${1:?Uso: gen-cert.sh <carpeta>}"
mkdir -p "$DEST"
if [[ -f "$DEST/server.crt" && -f "$DEST/ca.crt" ]]; then
  echo "[cert] ya existen en $DEST"; exit 0
fi
cd "$DEST"
openssl genrsa -out ca.key 2048 2>/dev/null
openssl req -x509 -new -nodes -key ca.key -sha256 -days 825 \
  -subj "/CN=Mensajero WebRTC CA (laboratorio UTP)" \
  -addext "basicConstraints=critical,CA:TRUE" \
  -addext "keyUsage=critical,keyCertSign,cRLSign" \
  -addext "subjectKeyIdentifier=hash" -out ca.crt
openssl genrsa -out server.key 2048 2>/dev/null
openssl req -new -key server.key -subj "/CN=nodoa" -out server.csr
cat > san.ext <<EXT
subjectAltName = DNS:nodoa, DNS:nodob, DNS:localhost, IP:192.168.56.10, IP:192.168.56.11, IP:127.0.0.1
basicConstraints = CA:FALSE
keyUsage = digitalSignature, keyEncipherment
extendedKeyUsage = serverAuth
EXT
openssl x509 -req -in server.csr -CA ca.crt -CAkey ca.key -CAcreateserial \
  -out server.crt -days 825 -sha256 -extfile san.ext 2>/dev/null
rm -f server.csr san.ext ca.srl
echo "[cert] generados en $DEST"
