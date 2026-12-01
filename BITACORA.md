# Bitácora

Laboratorio **Mensajero WebRTC** · Sistemas Distribuidos · UTP · Estudiante: **Sergio Iván Toro**

> Una entrada por sesión de trabajo: fecha, tiempo dedicado, qué se hizo, qué problema apareció y cómo se resolvió.
> Las horas están en hora de Colombia (UTC−5). Los registros de `journalctl` de las máquinas aparecen en UTC (17:07 UTC = 12:07 en Colombia).
> Las capturas citadas están en [`evidencias/`](evidencias/).

## Declaración de uso de inteligencia artificial

- **Asistente:** Claude (Anthropic).
- **Para qué lo usé:**
  1. Redactar el borrador del informe de investigación (`docs/informe_investigacion.pdf`) y su bibliografía.
  2. Evolucionar mis programas del laboratorio anterior (`servidor_eco.py`, `cliente_eco.py`, `cliente_rafaga.py`) hacia el servidor de
     señalización con WebSocket, el cliente de consola, la interfaz web y los scripts de aprovisionamiento.
  3. Generar los diagramas UML (PlantUML), el `README.md`, esta bitácora y el documento final.
  4. Orientación paso a paso para instalar, probar y **diagnosticar** los problemas descritos abajo, y proponer las correcciones al código.
- **Lo que hice yo:** ejecutar cada comando en mis máquinas virtuales, hacer las pruebas con el navegador, tomar las capturas,
  observar y reportar los resultados y errores, y decidir el camino a seguir cuando había alternativas.
- **Lo que no se verificó:** la validación de la causa de uno de los errores de certificados (Python 3.13+ y verificación estricta)
  se reprodujo con OpenSSL en el entorno donde se preparó el proyecto, no dentro de mis máquinas; el error de la imagen congelada
  en la segunda llamada se reprodujo y corrigió con un navegador de pruebas (cámaras simuladas) y luego lo comprobé yo en Edge.
- Respondo por todo lo entregado y puedo explicar cada parte en la sustentación.

## Plantilla de entrada

```
### AAAA-MM-DD · duración
- Qué hice:
- Problema que apareció:
- Cómo lo resolví:
- Cambios de arquitectura (y por qué):
```

---

### 2026-11-28 · 10 h en total, en cinco bloques de 2 h

> Duración declarada por el estudiante (estimada, no cronometrada). Los bloques dividen la jornada en partes de 2 horas según el trabajo realizado.

- **Bloque 1 (2 h) · Enunciado y punto de partida.** Leí el enunciado del laboratorio y repasé mis tres programas TCP del laboratorio anterior
  (`servidor_eco.py`, `cliente_eco.py`, `cliente_rafaga.py`) para decidir qué reutilizar.
- **Bloque 2 (2 h) · Investigación.** Con ayuda de la IA preparé el informe de investigación (bloques A–G, 54 referencias) y lo revisé.
- **Bloque 3 (2 h) · Diseño.** Definí la arquitectura (dos nodos, señalización, conexión entre navegadores) y se generaron los diagramas UML (PlantUML).
- **Bloque 4 (2 h) · Código.** Primera versión del servidor de señalización asyncio/aiohttp con enlace entre dos nodos, la interfaz web (HTML/CSS/JS) y los clientes de consola.
- **Bloque 5 (2 h) · Aprovisionamiento y preparación.** `Vagrantfile` y scripts de `provision/`; dejé listo el material para probar al día siguiente.
- **Problema que apareció:** ninguno de ejecución todavía; el sistema solo se había probado localmente en el entorno de desarrollo del asistente,
  no en mis máquinas virtuales ni en un navegador real.
- **Cómo lo resolví:** quedó pendiente de probar al día siguiente.
- **Cambios de arquitectura:** ninguno.

### 2026-11-30 · ≈ 10:17 a. m. – 7:00 p. m. · ≈ 8 h 40 min (con esperas de instalación)

#### Sesión 1 · 10:17 a. m. – 12:30 p. m. · Acceso a las máquinas, instalación y enlace entre nodos

- **Qué hice:** decidí **reutilizar las dos máquinas virtuales del laboratorio anterior** (Ubuntu 26.04.1 LTS, hostnames `servidor` y `cliente`,
  IP `192.168.56.10` y `192.168.56.11`, con NAT y solo-anfitrión, con internet) en lugar de crear máquinas nuevas con `vagrant up`.
  Recuperé el acceso (usuario `vboxuser`), copié el proyecto con `scp` e instalé cada nodo con `provision/instalar_manual.sh`
  (variante del aprovisionamiento para máquinas ya existentes).
- **Problema 1: bloqueo de `dpkg`.** El instalador falló con «Could not get lock /var/lib/dpkg/lock-frontend… held by unattended-upgr».
  - *Cómo lo resolví:* Ubuntu estaba aplicando actualizaciones automáticas. Esperé con un bucle que comprueba el bloqueo y repetí el script.
- **Problema 2: los nodos no se conectaban entre sí.** Ambos registros mostraban, cada 3 s,
  `Enlace a wss://nodoX:8443/nodo no disponible (ClientConnectorCertificateError)`.
  Evidencia: `02_error_certificado_cliente.png`, `02_error_certificado_servidor.png`.
  - *Primera causa:* Python 3.13+ activa por defecto la verificación estricta de certificados (`VERIFY_X509_STRICT`) y la autoridad
    certificadora que generaba `gen-cert.sh` no declaraba el uso de clave `keyCertSign`
    (`openssl verify -x509_strict`: «CA cert does not include key usage extension»).
    *Corrección:* `gen-cert.sh` ahora crea la CA con `basicConstraints`, `keyUsage=keyCertSign,cRLSign` y `subjectKeyIdentifier`;
    y el servidor relaja ese indicador en el enlace entre nodos.
  - *Segunda causa:* tras corregir, el error seguía. Comparé con `sha256sum` el `ca.crt` de cada máquina y eran **distintos**
    (`cf5ff189…` en `cliente`, `5a5a353f…` en `servidor`), porque `cliente` conservaba los certificados de una copia anterior del proyecto.
    Evidencia: `03_huellas_ca_distintas_cliente.png`, `03_huellas_ca_distintas_servidor.png` (el `Permission denied` de esas capturas se
    debe a que el comando se escribió sin `sudo`; los certificados instalados en `/etc/mensajero` son privados).
    *Corrección:* copié los certificados de `servidor` a `cliente` con `scp` y repetí la instalación de `nodob`.
  - *Resultado:* huellas iguales (`5a5a353f…`) y enlace en ambos sentidos: `ENLACE saliente conectado` y `ENLACE entrante desde nodo`.
    Evidencia: `01_enlace_nodos_cliente.png`, `01_enlace_nodos_servidor.png`.
- **Cambios de arquitectura (y por qué):**
  - Máquinas existentes (Ubuntu 26.04.1) en lugar de máquinas nuevas Ubuntu 22.04 con Vagrant: ya funcionaban y evitaba la descarga de la caja y los
    conflictos de VirtualBox con Hyper-V. `vagrant up` queda en el repositorio como alternativa **sin probar**.
  - Hostnames reales `servidor` y `cliente`; los nombres lógicos `nodoa` y `nodob` los resuelve `/etc/hosts`.
  - El certificado debe generarse **una sola vez** (en `nodoa`) y copiarse a `nodob`; `instalar_manual.sh` lo exige.

#### Sesión 2 · 12:44 p. m. – 1:15 p. m. · Interfaz web y chat entre nodos

- **Qué hice:** instalé la autoridad certificadora en Windows (`certutil -addstore -f "ROOT" ca.crt`), reinicié Edge y abrí
  `https://192.168.56.10:8443` y `https://192.168.56.11:8443` sin avisos de certificado. Conecté `Ana` (nodoa) y `Beto` (nodob) en la sala `lab1`
  y probé el chat en los dos sentidos. Evidencia: `04_interfaz_nodoa.png`, `04_interfaz_nodob.png`, `05_chat_ana_nodoa.png`, `05_chat_beto_nodob.png`
  (los mensajes llevan la etiqueta «vía P2P»: viajan por el RTCDataChannel y no por los nodos).
- **Problema 3: la interfaz mostraba el panel de video y la barra «Llamada entrante» desde el principio.**
  Evidencia: `04_error_css_barra_llamada_nodoa.png`, `04_error_css_barra_llamada_nodob.png`.
  - *Causa:* reglas CSS con `display` sobre `#app` y `.invitacion` anulaban el atributo `hidden`.
  - *Cómo lo resolví:* se agregó `[hidden]{display:none !important}` al inicio de `style.css`, lo instalé en los dos nodos y recargué.

#### Sesión 3 · 1:13 p. m. – 4:30 p. m. · Cámara, archivo de 25,7 MB, caída de nodo y llamada

- **Problema 4: «No se encontró cámara o micrófono en este equipo» al llamar.** Evidencia: `08_error_camara_no_encontrada_ana.png`.
  - *Diagnóstico:* la cámara no tenía permiso (Windows → Privacidad → Cámara; permiso de aplicaciones de escritorio) y el **micrófono del equipo está dañado**.
    La aplicación pedía cámara y micrófono en una sola petición y fallaba si faltaba cualquiera de los dos.
    Comprobé la cámara por separado en un sitio de prueba de cámara web desde Edge.
  - *Decisión de diseño (la tomé yo):* **degradación elegante**. Si el micrófono falla, la interfaz reintenta solo con cámara, avisa
    («Micrófono no disponible (NotFoundError): la llamada continúa solo con video») y deshabilita el botón de silenciar («Sin micrófono»).
    Evidencia: `08_llamada_ana_sin_microfono.png`, `08_llamada_beto_recibe_video.png`.
  - *Detalle:* tras instalar `app.js` seguía el mensaje viejo: Edge usaba el archivo en caché. Lo resolví recargando sin caché (`Ctrl + Shift + R`)
    y comprobando que `/static/app.js` contenía el código nuevo.
- **Prueba de archivo (tarde, antes de las 4:00 p. m.):** envié de Ana a Beto el video `videoprueba.mp4` de **26 978 416 bytes (25,7 MiB)** por el
  RTCDataChannel, lo descargué en el receptor y comparé con `Get-FileHash` el original y la copia descargada:
  mismos hashes (empiezan por `CF63DDA19CDE168F657FE7065D318ADF6367D19722D3…`) y `True` en la comparación. Evidencia: `06_archivo_26MB_sha256.png`.
- **Prueba de caída y reconexión de un nodo (≈ 4:00 – 4:03 p. m.):** con `sudo systemctl stop mensajero` en `servidor`, el registro de `cliente`
  mostró `Enlace a wss://nodoa:8443/nodo no disponible (ClientConnectorError); reintento en 3 s`; con `sudo systemctl start mensajero`
  el enlace volvió solo (`ENLACE entrante desde nodo 'nodoa'`, `ENLACE saliente conectado a wss://nodoa:8443/nodo`) y, al reconectar a
  Ana, aparecieron los `RELAY offer/answer/candidate` entre nodos. En la pantalla de Beto se vio «Ana se desconectó» y luego «Ana está en la sala (nodo nodoa)»
  con los canales P2P reabiertos. Evidencia: `07_caida_nodo_*.png`, `07_reconexion_relay_cliente.png`.
- **Problema 5: imagen congelada y segunda llamada sin video remoto.** Al colgar, el cuadro grande quedaba con la última imagen y en la
  llamada siguiente solo se veía el recuadro «Tú».
  - *Causa:* cada llamada crea pistas nuevas y la aplicación dejaba acumuladas en el mismo `MediaStream` las pistas de llamadas anteriores
    (en estado `muted`); el reproductor se quedaba con la primera.
  - *Diagnóstico:* con la IA reproduje el fallo con dos páginas en un navegador de pruebas (cámaras simuladas): en las llamadas 2 y 3 el remoto no se veía.
  - *Cómo lo resolví:* al llegar una pista nueva se descarta la anterior del mismo tipo (`pc.ontrack`) y al colgar se vacía el flujo remoto.
    Con la corrección, tres llamadas seguidas (llamando cada vez uno distinto) funcionaron en la prueba, y después lo comprobé yo en Edge
    (varias llamadas, enviar mensajes e imágenes).
- **Cambios de arquitectura (y por qué):**
  - Llamada con **audio y video obligatorios → video obligatorio y audio opcional** (por el micrófono dañado).
  - El mensaje final del script de instalación mostraba una dirección IPv6; ahora muestra la IP `192.168.56.x`.

### Pendiente al cierre de esta entrada (11/30, 7:00 p. m.)

- Enviar un **audio** y un **archivo de texto** (el enunciado pide audio, video y texto) y capturar «Enviado ✓» / «Recibido ✓» en la interfaz.
- Capturar el error **«archivo interrumpido»** y una captura con las dos pestañas en llamada a la vez.
- Probar el **audio de la llamada** y el botón **Silenciar** con un micrófono funcional (no se pudo con el equipo actual).
- Subir el repositorio, grabar el video de demostración (≤ 5 min) y poner su enlace en el README.
