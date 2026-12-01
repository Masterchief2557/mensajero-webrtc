#!/usr/bin/env bash
# Instalación SIN Vagrant, dentro de una VM Ubuntu ya existente.
# Uso (desde la carpeta del proyecto, dentro de la VM):
#     sudo bash provision/instalar_manual.sh nodoa     # en la VM servidor (192.168.56.10)
#     sudo bash provision/instalar_manual.sh nodob     # en la VM cliente   (192.168.56.11)
set -euo pipefail
NODO="${1:?Uso: sudo bash provision/instalar_manual.sh nodoa|nodob}"
case "$NODO" in
  nodoa) PEER=nodob ;;
  nodob) PEER=nodoa ;;
  *) echo "El nodo debe ser nodoa o nodob"; exit 1 ;;
esac
PROJ_TMP="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
if [[ "$NODO" == "nodob" && ! -f "$PROJ_TMP/certs/ca.crt" ]]; then
  echo "ERROR: nodob debe usar la MISMA autoridad certificadora que nodoa."
  echo "Instala primero nodoa y copia su carpeta certs/ a este nodo, por ejemplo:"
  echo "  scp -r vboxuser@192.168.56.10:~/mensajero-webrtc/certs ~/mensajero-webrtc/"
  exit 1
fi
export PROJ="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
export NODE_NAME="$NODO" PEER_HOST="$PEER" IP_A=192.168.56.10 IP_B=192.168.56.11
bash "$PROJ/provision/provision.sh"
