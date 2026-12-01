#!/usr/bin/env python3
"""
CLIENTE DE CONSOLA - MENSAJERO WEBRTC (Fase 2: demostración sin interfaz)

Evolución de cliente_eco.py: mismos argumentos <IP_O_NOMBRE> <PUERTO>, misma cuádrupla,
mismo bucle de lectura, pero ahora habla WebSocket + JSON con el servidor de señalización.

Uso:
  python3 cliente_consola.py nodoa 8443 [--sala sala1] [--nombre Ana] [--ca /ruta/ca.crt | --insecure]
Escribe un texto y se envía como 'chat' a los demás participantes de la sala. SALIR termina.
"""
import argparse
import asyncio
import json
import ssl
import sys

import aiohttp


def contexto_ssl(args):
    if args.insecure:
        ctx = ssl.create_default_context()
        ctx.check_hostname, ctx.verify_mode = False, ssl.CERT_NONE
        return ctx
    return ssl.create_default_context(cafile=args.ca) if args.ca else ssl.create_default_context()


async def leer_consola():
    return await asyncio.get_running_loop().run_in_executor(None, sys.stdin.readline)


async def recibir(ws, estado):
    async for m in ws:
        if m.type != aiohttp.WSMsgType.TEXT:
            continue
        msg = json.loads(m.data)
        t = msg["type"]
        if t == "joined":
            estado["id"] = msg["id"]
            estado["peers"] = {p["id"]: p for p in msg["peers"]}
            print(f"\n[servidor] Unido como {msg['id']} en nodo '{msg['node']}'. En la sala: "
                  f"{[p['name'] + '@' + p['node'] for p in msg['peers']] or 'nadie todavía'}")
        elif t == "peer-joined":
            estado["peers"][msg["peer"]["id"]] = msg["peer"]
            print(f"\n[servidor] Entró {msg['peer']['name']} (nodo '{msg['peer']['node']}')")
        elif t == "peer-left":
            p = estado["peers"].pop(msg["id"], None)
            print(f"\n[servidor] Salió {p['name'] if p else msg['id']}")
        elif t == "chat":
            quien = estado["peers"].get(msg["from"], {}).get("name", msg["from"])
            print(f"\n<{quien}> {msg['data']['text']}")
        elif t == "error":
            print(f"\n[error] {msg['message']}")
        else:
            print(f"\n[{t}] {msg}")
        print("> ", end="", flush=True)
    print("\nEl servidor cerró la conexión.")


async def main(args):
    esquema = "ws" if args.sin_tls else "wss"
    url = f"{esquema}://{args.host}:{args.puerto}/ws"
    print("=" * 60)
    print("CLIENTE DE CONSOLA")
    print("=" * 60)
    print(f"Conectando a {url}...")
    async with aiohttp.ClientSession() as sesion:
        async with sesion.ws_connect(url, ssl=None if args.sin_tls else contexto_ssl(args)) as ws:
            sock = ws._response.connection.transport.get_extra_info("sockname")
            peer = ws._response.connection.transport.get_extra_info("peername")
            print("Conexión establecida.\n")
            print("CUÁDRUPLA TCP")
            print(f"IP origen       : {sock[0]}")
            print(f"Puerto origen   : {sock[1]}")
            print(f"IP destino      : {peer[0]}")
            print(f"Puerto destino  : {peer[1]}")
            await ws.send_str(json.dumps({"type": "join", "room": args.sala, "name": args.nombre}))
            estado = {"id": None, "peers": {}}
            tarea = asyncio.create_task(recibir(ws, estado))
            while not tarea.done():
                print("> ", end="", flush=True)
                lector = asyncio.create_task(leer_consola())
                hecho, _ = await asyncio.wait({lector, tarea}, return_when=asyncio.FIRST_COMPLETED)
                if lector not in hecho:
                    lector.cancel()
                    break
                texto = lector.result().strip()
                if texto.upper() == "SALIR" or texto == "":
                    if texto == "":
                        continue
                    print("Cerrando conexión...")
                    break
                for pid in list(estado["peers"]):
                    await ws.send_str(json.dumps({"type": "chat", "to": pid,
                                                  "data": {"text": texto, "name": args.nombre}}))
                if not estado["peers"]:
                    print("(no hay nadie más en la sala; mensaje no enviado)")
            tarea.cancel()
    print("Conexión cerrada.")


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("host")
    ap.add_argument("puerto", type=int)
    ap.add_argument("--sala", default="sala1")
    ap.add_argument("--nombre", default="consola")
    ap.add_argument("--ca", help="ruta a ca.crt para validar el servidor")
    ap.add_argument("--insecure", action="store_true", help="no validar el certificado (solo laboratorio)")
    ap.add_argument("--sin-tls", action="store_true", help="usar ws:// (solo pruebas locales con TLS=0)")
    try:
        asyncio.run(main(ap.parse_args()))
    except KeyboardInterrupt:
        pass
