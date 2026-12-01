#!/usr/bin/env bash
# Aprovisionamiento idempotente de un nodo. Se ejecuta como root dentro de la VM.
set -euo pipefail
: "${NODE_NAME:?}" "${PEER_HOST:?}" "${IP_A:?}" "${IP_B:?}"
export DEBIAN_FRONTEND=noninteractive
PROJ="${PROJ:-/vagrant}"   # carpeta del proyecto (con Vagrant es /vagrant; en VM manual la fija instalar_manual.sh)

echo "[1/6] Paquetes"
apt-get update -qq
apt-get install -y -qq python3-aiohttp openssl ufw curl >/dev/null

echo "[2/6] Resolución de nombres (/etc/hosts)"
sed -i '/# mensajero$/d' /etc/hosts
printf '%s nodoa # mensajero\n%s nodob # mensajero\n' "$IP_A" "$IP_B" >> /etc/hosts

echo "[3/6] Certificados TLS (CA local compartida en "$PROJ"/certs)"
bash "$PROJ"/provision/gen-cert.sh "$PROJ"/certs
id mensajero >/dev/null 2>&1 || useradd --system --home-dir /opt/mensajero --shell /usr/sbin/nologin mensajero
install -d -o root -g mensajero -m 750 /etc/mensajero/certs
install -m 644 -o root -g mensajero "$PROJ"/certs/ca.crt     /etc/mensajero/certs/ca.crt
install -m 644 -o root -g mensajero "$PROJ"/certs/server.crt /etc/mensajero/certs/server.crt
install -m 640 -o root -g mensajero "$PROJ"/certs/server.key /etc/mensajero/certs/server.key

echo "[4/6] Aplicación en /opt/mensajero"
rm -rf /opt/mensajero && mkdir -p /opt/mensajero
cp -r "$PROJ"/server/. /opt/mensajero/
chown -R root:mensajero /opt/mensajero && chmod -R g+rX,o-rwx /opt/mensajero

echo "[5/6] Servicio systemd"
cat > /etc/systemd/system/mensajero.service <<UNIT
[Unit]
Description=Servidor de señalizacion - Mensajero WebRTC (${NODE_NAME})
After=network-online.target
Wants=network-online.target

[Service]
User=mensajero
Group=mensajero
Environment=NODE_NAME=${NODE_NAME}
Environment=PEER_HOST=${PEER_HOST}
Environment=PORT=8443
Environment=CERT_DIR=/etc/mensajero/certs
Environment=PYTHONUNBUFFERED=1
ExecStart=/usr/bin/python3 /opt/mensajero/servidor_senalizacion.py
Restart=always
RestartSec=2

[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
systemctl enable mensajero >/dev/null 2>&1
systemctl restart mensajero

echo "[6/6] Cortafuegos (ufw): 22/tcp (SSH) y 8443/tcp (HTTPS/WSS)"
ufw allow 22/tcp >/dev/null
ufw allow 8443/tcp >/dev/null
ufw --force enable >/dev/null

sleep 2
systemctl is-active mensajero
IP_LOCAL=$(hostname -I | tr ' ' '\n' | grep -m1 '^192\.168\.56\.' || hostname -I | awk '{print $1}')
echo "Listo: https://${IP_LOCAL}:8443  (nodo ${NODE_NAME})"
