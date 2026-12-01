# Mensajero WebRTC en dos máquinas virtuales

Laboratorio de **Sistemas Distribuidos** · Ingeniería de Sistemas y Computación · Universidad Tecnológica de Pereira
Docente: Felipe Gutiérrez Isaza · Estudiante: **Sergio Iván Toro**

Dos nodos Ubuntu (VirtualBox), cada uno con un servidor de señalización en Python (asyncio + aiohttp).
Los navegadores hacen **chat, videollamada y envío de archivos directamente entre sí** (WebRTC);
los nodos solo coordinan (señalización) y se reenvían los mensajes entre ellos.

## Entregables y dónde están

| Entregable del enunciado | Archivo / carpeta |
|---|---|
| Código fuente del servidor y de la interfaz | [`server/`](server/) (`servidor_senalizacion.py`, `static/`) |
| Despliegue reproducible | [`Vagrantfile`](Vagrantfile) y [`provision/`](provision/) |
| README (este archivo) | `README.md` |
| Informe de investigación (PDF) | [`docs/informe_investigacion.pdf`](docs/informe_investigacion.pdf) |
| Documento final (PDF): manual técnico, manual de usuario y explicación | [`docs/documento_final.pdf`](docs/documento_final.pdf) |
| Diagramas UML (fuentes `.puml` y `.png`) | [`docs/uml/`](docs/uml/) |
| Bitácora | [`BITACORA.md`](BITACORA.md) |
| Capturas de evidencia | [`evidencias/`](evidencias/) |
| Video de demostración (máx. 5 min) | [Video de demostración (Google Drive)](https://drive.google.com/drive/folders/1_zz2c21D0wn5tN3VYdIoLu-C5vSAJdjH?usp=drive_link) |

## Resumen de lo que funciona y lo que no

Probado por el estudiante en sus máquinas (ver documento final y `evidencias/`):

- Dos nodos, red solo-anfitrión y NAT, nombres `nodoa` / `nodob` por `/etc/hosts`, servicio systemd, cortafuegos ufw.
- Enlace entre nodos por WSS en ambos sentidos, con reconexión automática (cada 3 s).
- Interfaz web servida por HTTPS desde cada nodo; chat entre usuarios conectados a nodos distintos.
- Videollamada entre dos usuarios (repetible: varias llamadas seguidas), apagar cámara, colgar, 480p/720p.
- Envío de un archivo de 25,7 MB (26 978 416 bytes) con verificación SHA-256 correcta.
- Caída y recuperación de un nodo.

Limitaciones y pendientes (honestamente):

- **Audio:** el equipo de pruebas tiene el micrófono dañado. La interfaz continúa la llamada **solo con video** y deshabilita el botón de silenciar. El audio y el botón Silenciar **no se pudieron demostrar** en ese equipo.
- **`vagrant up` no se ha probado** en el equipo del estudiante. El camino que sí se probó es la **instalación manual** en dos máquinas Ubuntu ya existentes (sección B).
- Los dos «usuarios» de las pruebas son dos pestañas del mismo navegador en un único equipo anfitrión.
- No hay servidor TURN: con NAT estricto entre redes distintas la conexión directa podría fallar.
- Salas de **2 participantes** (`MAX_SALA=2`). El RETO (llamada grupal y pantalla compartida) **no se implementó**.

## Requisitos

- VirtualBox 7.x en el equipo anfitrión y un navegador Chromium (Edge o Chrome).
- Dos máquinas virtuales Ubuntu Server con **dos adaptadores**: NAT (internet) y **solo-anfitrión** con IP fija.
  Las pruebas se hicieron con **Ubuntu 26.04.1 LTS** (Python 3.14, aiohttp 3.13).
- Internet en las máquinas (apt) y acceso al STUN público `stun.l.google.com:19302` desde el navegador.
- Cámara y micrófono en el anfitrión para la videollamada (sin micrófono la llamada sigue solo con video).

| Nodo | Nombre lógico | IP solo-anfitrión | Servicio |
|---|---|---|---|
| A | `nodoa` | 192.168.56.10 | `mensajero.service`, TCP 8443 |
| B | `nodob` | 192.168.56.11 | `mensajero.service`, TCP 8443 |

> En las pruebas del estudiante los *hostnames* reales eran `servidor` (nodo A) y `cliente` (nodo B).
> Los nombres lógicos `nodoa` / `nodob` los resuelve el archivo `/etc/hosts` que escribe el script de instalación.

## Despliegue

### Opción A. Instalación manual en dos máquinas Ubuntu existentes (probada)

1. **Copiar el proyecto** a las dos máquinas (desde PowerShell, en la carpeta del repositorio):

   ```
   scp -r . vboxuser@192.168.56.10:~/mensajero-webrtc
   scp -r . vboxuser@192.168.56.11:~/mensajero-webrtc
   ```

   (o `git clone` del repositorio dentro de cada máquina).
2. **Nodo A** (`192.168.56.10`): genera la autoridad certificadora y el certificado, e instala el servicio.

   ```
   cd ~/mensajero-webrtc
   sudo bash provision/instalar_manual.sh nodoa
   ```
3. **Copiar los certificados al nodo B.** Los dos nodos deben compartir **la misma** autoridad (si no, el enlace
   entre nodos falla con `ClientConnectorCertificateError`). Desde el nodo B:

   ```
   scp -r vboxuser@192.168.56.10:~/mensajero-webrtc/certs ~/mensajero-webrtc/
   ```
4. **Nodo B** (`192.168.56.11`):

   ```
   cd ~/mensajero-webrtc
   sudo bash provision/instalar_manual.sh nodob
   ```
5. **Comprobar** en cada nodo:

   ```
   sudo systemctl status mensajero --no-pager | head -5
   sudo journalctl -u mensajero -n 10 --no-pager
   ```

   Debe aparecer `ENLACE saliente conectado a wss://...:8443/nodo` y `ENLACE entrante desde nodo '...'`.

El script es **idempotente**: se puede repetir. Si `apt` dice que el bloqueo `dpkg` está en uso, Ubuntu está aplicando
actualizaciones automáticas; espera a que termine (o repite el comando).

### Opción B. Vagrant (preparada, **no probada** por el estudiante)

```
vagrant up        # crea nodoa y nodob (Ubuntu 22.04, ubuntu/jammy64) y ejecuta provision/provision.sh
vagrant status
```

Con Vagrant la carpeta `/vagrant` es compartida, así que los dos nodos reutilizan los mismos certificados generados
por `provision/gen-cert.sh`. En Windows, Hyper-V/WSL2 pueden entrar en conflicto con VirtualBox.

## Confiar en la autoridad certificadora (para usar la cámara)

La cámara y el micrófono solo funcionan en un **contexto seguro** (HTTPS). Los nodos usan un certificado de una autoridad local:

1. Trae `ca.crt` al anfitrión:  `scp vboxuser@192.168.56.10:~/mensajero-webrtc/certs/ca.crt .`
2. En PowerShell **como administrador**:  `certutil -addstore -f "ROOT" ca.crt`
3. Cierra y reabre el navegador por completo.

## Uso

1. Abre `https://192.168.56.10:8443` (usuario 1) y `https://192.168.56.11:8443` (usuario 2) en **dos pestañas del mismo navegador**.
2. Nombre distinto en cada una y **la misma sala** (por ejemplo `lab1`) → **Conectar**.
3. Chat, **Llamar / Contestar / Rechazar**, **Silenciar**, **Apagar cámara**, **Colgar**, y **Choose Files** para enviar archivos.

Más detalle y capturas: `docs/documento_final.pdf` (Parte B, manual de usuario).

## Puertos

| Puerto | Protocolo | Dónde | Uso |
|---|---|---|---|
| 8443 | TCP (HTTPS / WSS) | cada máquina | interfaz, `/ws`, `/nodo`, `/config`, `/salud` |
| 22 | TCP | cada máquina | SSH |
| 19302 | UDP | navegador → STUN público | descubrimiento de candidatos ICE |
| efímeros | UDP | navegador ↔ navegador | medios (SRTP) y datos (SCTP sobre DTLS) |

El cortafuegos (`ufw`) de cada máquina permite solo 22/tcp y 8443/tcp. No hay tráfico de medios por las máquinas.

## Pruebas desde consola (sin interfaz)

```
python3 tools/cliente_consola.py nodoa 8443 --nombre Ana  --ca /etc/mensajero/certs/ca.crt     # en el nodo A
python3 tools/cliente_consola.py nodob 8443 --nombre Beto --ca /etc/mensajero/certs/ca.crt     # en el nodo B
python3 tools/prueba_rafaga.py   nodoa 8443 --ca /etc/mensajero/certs/ca.crt                  # evolución de cliente_rafaga.py
curl --cacert certs/ca.crt https://192.168.56.10:8443/salud                                   # estado del nodo
```

## Problemas conocidos

- **Micrófono ausente o dañado:** la llamada sigue solo con video (aviso «Micrófono no disponible…»); Silenciar queda deshabilitado.
- **Caché del navegador** tras actualizar archivos estáticos: recargar sin caché (`Ctrl + Shift + R`).
- **Bloqueo `dpkg`** durante la primera instalación por actualizaciones automáticas de Ubuntu: esperar o repetir el script.
- **Certificados distintos entre nodos:** si la huella `sha256sum /etc/mensajero/certs/ca.crt` difiere, el enlace entre nodos falla.
- **Dos navegadores distintos** compiten por la cámara: usar pestañas del mismo navegador.
- Archivos grandes se acumulan en memoria en el receptor antes de la descarga (adecuado para decenas de MB).

## Estructura del repositorio

```
.
├── README.md                  este archivo
├── BITACORA.md                bitácora por sesión (con declaración de uso de IA)
├── Vagrantfile                despliegue con Vagrant (opción B)
├── provision/                 provision.sh, gen-cert.sh, instalar_manual.sh
├── server/                    servidor_senalizacion.py y static/ (index.html, style.css, app.js)
├── tools/                     cliente_consola.py, prueba_rafaga.py
├── docs/
│   ├── informe_investigacion.pdf
│   ├── documento_final.pdf    manual técnico + manual de usuario + explicación
│   └── uml/                   diagramas (.puml y .png)
└── evidencias/                capturas citadas en la bitácora y en el documento final
```

## Protocolo de señalización (JSON sobre WSS)

Cliente → servidor: `join {room, name}` y mensajes dirigidos `{type, to, data}` con `type` ∈
`offer`, `answer`, `candidate`, `chat`, `call-invite`, `call-reject`, `bye`.
Servidor → cliente: `joined`, `peer-joined`, `peer-left`, `error` y los mensajes reenviados con `from`.
Entre nodos (`/nodo`): `hello`, `sync`, `join`, `leave`, `relay`.

## Uso de inteligencia artificial

Declarado en detalle en [`BITACORA.md`](BITACORA.md): se usó un asistente de IA (Claude, Anthropic) para el borrador del informe,
la evolución del código, la documentación y la orientación de diagnóstico. El estudiante ejecutó las pruebas en sus máquinas.
