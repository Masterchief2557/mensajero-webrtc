#!/usr/bin/env python3
"""
SERVIDOR DE SEÑALIZACIÓN - MENSAJERO WEBRTC (UTP · Sistemas Distribuidos)

Evolución de servidor_eco.py:
  * socket TCP + accept() de UN cliente  ->  servidor asyncio con MUCHOS clientes.
  * recv(1024) sin límites de mensaje    ->  WebSocket (RFC 6455): cada mensaje llega completo.
  * un solo nodo                         ->  dos nodos que se reenvían los mensajes entre sí.

Variables de entorno:
  NODE_NAME  nombre lógico del nodo        (ej. nodoa)
  PEER_HOST  nombre del OTRO nodo          (ej. nodob)  -> se resuelve por /etc/hosts, no hay IP en el código
  PEER_PORT  puerto del otro nodo          (por defecto = PORT)
  PORT       puerto HTTPS/WSS              (por defecto 8443)
  CERT_DIR   carpeta con server.crt, server.key y ca.crt
  TLS        1 (defecto) o 0 para HTTP/WS sin cifrar (solo pruebas locales)
  MAX_SALA   máximo de participantes por sala (defecto 2)
  STUN_URLS  lista separada por comas (defecto stun:stun.l.google.com:19302)
"""
import asyncio
import json
import logging
import os
import re
import socket
import ssl
import uuid
from pathlib import Path

from aiohttp import ClientSession, ClientTimeout, WSMsgType, web

NODE_NAME = os.environ.get("NODE_NAME", socket.gethostname())
PEER_HOST = os.environ.get("PEER_HOST", "")
PORT = int(os.environ.get("PORT", "8443"))
PEER_PORT = int(os.environ.get("PEER_PORT", str(PORT)))
CERT_DIR = Path(os.environ.get("CERT_DIR", "/etc/mensajero/certs"))
USE_TLS = os.environ.get("TLS", "1") == "1"
MAX_SALA = int(os.environ.get("MAX_SALA", "2"))
STUN_URLS = [u for u in os.environ.get("STUN_URLS", "stun:stun.l.google.com:19302").split(",") if u]
STATIC_DIR = Path(__file__).parent / "static"

# Tipos de mensaje que un cliente puede dirigir a otro participante.
TIPOS_RELAY = {"offer", "answer", "candidate", "chat", "call-invite", "call-reject", "bye"}
PATRON_SALA = re.compile(r"^[\w-]{1,32}$")

logging.basicConfig(level=logging.INFO,
                    format=f"%(asctime)s [{NODE_NAME}] %(message)s", datefmt="%H:%M:%S")
log = logging.getLogger("senalizacion")


class Cliente:
    """Un navegador (o cliente de consola) conectado a ESTE nodo."""
    def __init__(self, cid, ws, addr):
        self.id, self.ws, self.addr = cid, ws, addr
        self.nombre, self.sala = None, None

    def resumen(self):
        return {"id": self.id, "name": self.nombre, "room": self.sala, "node": NODE_NAME}


class Estado:
    def __init__(self):
        self.locales = {}            # id -> Cliente
        self.remotos = {}            # id -> {id,name,room,node}   (clientes del otro nodo)
        self.enlace_saliente = None  # WebSocket cliente hacia /nodo del otro nodo
        self.enlaces_entrantes = {}  # ws -> nombre del nodo remoto


E = Estado()


def miembros_sala(sala, excepto=None):
    """Participantes de una sala en TODO el sistema (locales + remotos)."""
    res = [c.resumen() for c in E.locales.values() if c.sala == sala]
    res += [r for r in E.remotos.values() if r["room"] == sala]
    return [m for m in res if m["id"] != excepto]


async def enviar_local(cli, msg):
    try:
        await cli.ws.send_str(json.dumps(msg))
        return True
    except Exception as exc:  # conexión caída
        log.info("No se pudo enviar a %s: %s", cli.id, exc)
        return False


async def enviar_a_nodo(msg):
    """Envía un mensaje al otro nodo por el enlace saliente. False si no hay enlace."""
    ws = E.enlace_saliente
    if ws is None or ws.closed:
        return False
    try:
        await ws.send_str(json.dumps(msg))
        return True
    except Exception as exc:
        log.info("Fallo enviando al nodo remoto: %s", exc)
        return False


async def difundir_sala_local(sala, msg, excepto=None):
    for c in list(E.locales.values()):
        if c.sala == sala and c.id != excepto:
            await enviar_local(c, msg)


# ------------------------------------------------------------------ clientes
async def procesar_cliente(cli, texto):
    try:
        msg = json.loads(texto)
        tipo = msg["type"]
    except (ValueError, KeyError, TypeError):
        await enviar_local(cli, {"type": "error", "message": "JSON inválido o sin campo 'type'"})
        return

    if tipo == "join":
        if cli.sala:
            await enviar_local(cli, {"type": "error", "message": "Ya estás en una sala"})
            return
        sala = str(msg.get("room", ""))
        nombre = str(msg.get("name", "")).strip()[:32] or cli.id
        if not PATRON_SALA.match(sala):
            await enviar_local(cli, {"type": "error", "message": "Nombre de sala inválido (1-32: letras, números, - _)"})
            return
        if len(miembros_sala(sala)) >= MAX_SALA:
            await enviar_local(cli, {"type": "error", "message": f"La sala '{sala}' está llena ({MAX_SALA})"})
            return
        cli.sala, cli.nombre = sala, nombre
        log.info("CLIENTE %s entra a sala '%s' como '%s'", cli.id, sala, nombre)
        # 1) responder al que entra, 2) avisar a locales, 3) avisar al otro nodo
        await enviar_local(cli, {"type": "joined", "id": cli.id, "node": NODE_NAME,
                                 "peers": miembros_sala(sala, excepto=cli.id)})
        await difundir_sala_local(sala, {"type": "peer-joined", "peer": cli.resumen()}, excepto=cli.id)
        await enviar_a_nodo({"op": "join", "cliente": cli.resumen()})
        return

    if not cli.sala:
        await enviar_local(cli, {"type": "error", "message": "Primero envía 'join'"})
        return

    if tipo in TIPOS_RELAY:
        destino = msg.get("to")
        sobre = {"type": tipo, "from": cli.id, "to": destino, "data": msg.get("data")}
        if destino in E.locales and E.locales[destino].sala == cli.sala:
            via = "local"
            ok = await enviar_local(E.locales[destino], sobre)
        elif destino in E.remotos and E.remotos[destino]["room"] == cli.sala:
            via = "enlace entre nodos"
            ok = await enviar_a_nodo({"op": "relay", "msg": sobre})
        else:
            await enviar_local(cli, {"type": "error", "message": f"Destinatario '{destino}' no encontrado en la sala"})
            return
        extra = ""
        if tipo == "chat" and isinstance(msg.get("data"), dict):
            extra = f" texto={str(msg['data'].get('text', ''))[:60]!r}"
        log.info("RELAY %-11s %s -> %s (%s)%s", tipo, cli.id, destino, via, extra)
        if not ok:
            await enviar_local(cli, {"type": "error", "message": "No se pudo entregar (nodo remoto no disponible)"})
        return

    await enviar_local(cli, {"type": "error", "message": f"Tipo desconocido: {tipo}"})


async def salir(cli):
    E.locales.pop(cli.id, None)
    if cli.sala:
        log.info("CLIENTE %s sale de la sala '%s'", cli.id, cli.sala)
        await difundir_sala_local(cli.sala, {"type": "peer-left", "id": cli.id})
        await enviar_a_nodo({"op": "leave", "id": cli.id})


async def ws_cliente(request):
    ws = web.WebSocketResponse(heartbeat=20, max_msg_size=1_000_000)
    await ws.prepare(request)
    cli = Cliente(f"{NODE_NAME}-{uuid.uuid4().hex[:6]}", ws, request.remote)
    E.locales[cli.id] = cli
    log.info("CONEXIÓN cliente %s desde %s", cli.id, cli.addr)
    try:
        async for m in ws:
            if m.type == WSMsgType.TEXT:
                await procesar_cliente(cli, m.data)
    finally:
        await salir(cli)
    return ws


# ------------------------------------------------------------ enlace entre nodos
async def ws_nodo(request):
    """Extremo receptor del enlace: el otro nodo nos envía presencia y mensajes."""
    ws = web.WebSocketResponse(heartbeat=20, max_msg_size=1_000_000)
    await ws.prepare(request)
    E.enlaces_entrantes[ws] = "?"
    try:
        async for m in ws:
            if m.type != WSMsgType.TEXT:
                continue
            msg = json.loads(m.data)
            op = msg.get("op")
            if op == "hello":
                E.enlaces_entrantes[ws] = msg.get("nodo", "?")
                log.info("ENLACE entrante desde nodo '%s'", E.enlaces_entrantes[ws])
            elif op == "sync":
                nodo = E.enlaces_entrantes[ws]
                await limpiar_remotos(nodo)
                for c in msg.get("clientes", []):
                    await registrar_remoto(c)
            elif op == "join":
                await registrar_remoto(msg["cliente"])
            elif op == "leave":
                r = E.remotos.pop(msg["id"], None)
                if r:
                    log.info("REMOTO %s salió de la sala '%s'", r["id"], r["room"])
                    await difundir_sala_local(r["room"], {"type": "peer-left", "id": r["id"]})
            elif op == "relay":
                sobre = msg["msg"]
                dest = E.locales.get(sobre.get("to"))
                if dest:
                    log.info("RELAY %-11s %s -> %s (recibido del nodo remoto)", sobre["type"], sobre["from"], dest.id)
                    await enviar_local(dest, sobre)
    finally:
        nodo = E.enlaces_entrantes.pop(ws, "?")
        log.info("ENLACE entrante con '%s' cerrado", nodo)
        await limpiar_remotos(nodo)
    return ws


async def registrar_remoto(c):
    E.remotos[c["id"]] = c
    log.info("REMOTO %s (%s) en sala '%s' del nodo '%s'", c["id"], c["name"], c["room"], c["node"])
    await difundir_sala_local(c["room"], {"type": "peer-joined", "peer": c})


async def limpiar_remotos(nodo):
    for rid in [i for i, r in E.remotos.items() if r["node"] == nodo]:
        r = E.remotos.pop(rid)
        await difundir_sala_local(r["room"], {"type": "peer-left", "id": rid})


async def mantener_enlace(app):
    """Conecta (con reintentos) al otro nodo USANDO SU NOMBRE (PEER_HOST)."""
    if not PEER_HOST:
        log.info("Sin PEER_HOST: nodo único, no hay enlace entre nodos")
        return
    esquema = "wss" if USE_TLS else "ws"
    url = f"{esquema}://{PEER_HOST}:{PEER_PORT}/nodo"
    ctx = None
    if USE_TLS:
        ctx = ssl.create_default_context(cafile=str(CERT_DIR / "ca.crt"))
        # Python >= 3.13 activa VERIFY_X509_STRICT; la CA local ya cumple, pero se relaja por compatibilidad.
        ctx.verify_flags &= ~ssl.VERIFY_X509_STRICT
    async with ClientSession(timeout=ClientTimeout(total=None, sock_connect=5)) as sesion:
        while True:
            try:
                async with sesion.ws_connect(url, ssl=ctx, heartbeat=15) as ws:
                    E.enlace_saliente = ws
                    log.info("ENLACE saliente conectado a %s", url)
                    await ws.send_str(json.dumps({"op": "hello", "nodo": NODE_NAME}))
                    await ws.send_str(json.dumps({"op": "sync",
                                                  "clientes": [c.resumen() for c in E.locales.values() if c.sala]}))
                    async for _ in ws:   # solo se usa para enviar; leer detecta el cierre
                        pass
            except asyncio.CancelledError:
                raise
            except Exception as exc:
                log.info("Enlace a %s no disponible (%s); reintento en 3 s", url, exc.__class__.__name__)
            finally:
                E.enlace_saliente = None
            await asyncio.sleep(3)


# ------------------------------------------------------------------ HTTP
async def config(_):
    return web.json_response({"node": NODE_NAME, "iceServers": [{"urls": STUN_URLS}]})


async def salud(_):
    return web.json_response({
        "nodo": NODE_NAME,
        "clientes_locales": [c.resumen() for c in E.locales.values() if c.sala],
        "clientes_remotos": list(E.remotos.values()),
        "enlace_saliente": E.enlace_saliente is not None and not E.enlace_saliente.closed,
        "enlaces_entrantes": list(E.enlaces_entrantes.values()),
    })


async def indice(_):
    return web.FileResponse(STATIC_DIR / "index.html")


async def iniciar_tareas(app):
    app["enlace"] = asyncio.create_task(mantener_enlace(app))


async def detener_tareas(app):
    app["enlace"].cancel()


def crear_app():
    app = web.Application()
    app.add_routes([web.get("/", indice), web.get("/ws", ws_cliente), web.get("/nodo", ws_nodo),
                    web.get("/config", config), web.get("/salud", salud),
                    web.static("/static", STATIC_DIR)])
    app.on_startup.append(iniciar_tareas)
    app.on_cleanup.append(detener_tareas)
    return app


if __name__ == "__main__":
    ctx = None
    if USE_TLS:
        ctx = ssl.create_default_context(ssl.Purpose.CLIENT_AUTH)
        ctx.load_cert_chain(CERT_DIR / "server.crt", CERT_DIR / "server.key")
    print("=" * 60)
    print(f"SERVIDOR DE SEÑALIZACIÓN · nodo '{NODE_NAME}'")
    print(f"Escuchando en {'https' if USE_TLS else 'http'}://0.0.0.0:{PORT}   peer='{PEER_HOST or '-'}'")
    print("=" * 60)
    web.run_app(crear_app(), host="0.0.0.0", port=PORT, ssl_context=ctx, print=None)
