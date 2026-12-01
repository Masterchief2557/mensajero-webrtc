#!/usr/bin/env python3
"""
PRUEBA DE RÁFAGA (evolución de cliente_rafaga.py, experimento E4)

En TCP, tres sendall() ("uno","dos","tres") pueden llegar en UN solo recv() como "unodostres",
porque TCP es un flujo de bytes sin fronteras de mensaje (RFC 9293).
En WebSocket cada send_str() llega como un mensaje independiente (RFC 6455): hacen falta
tres receive(). El cliente se envía los mensajes a sí mismo a través del servidor.

Uso: python3 prueba_rafaga.py <host> <puerto> [--ca ca.crt | --insecure] [--sin-tls]
"""
import argparse
import asyncio
import json
import ssl

import aiohttp


async def main(a):
    url = f"{'ws' if a.sin_tls else 'wss'}://{a.host}:{a.puerto}/ws"
    ctx = None
    if not a.sin_tls:
        ctx = ssl.create_default_context(cafile=a.ca) if a.ca else ssl.create_default_context()
        if a.insecure:
            ctx.check_hostname, ctx.verify_mode = False, ssl.CERT_NONE
    async with aiohttp.ClientSession() as s, s.ws_connect(url, ssl=ctx) as ws:
        print(f"Conectado a {url}")
        await ws.send_str(json.dumps({"type": "join", "room": "rafaga", "name": "rafaga"}))
        mi_id = json.loads((await ws.receive()).data)["id"]
        for palabra in ("uno", "dos", "tres"):
            print(f"send_str() -> {palabra}")
            await ws.send_str(json.dumps({"type": "chat", "to": mi_id, "data": {"text": palabra}}))
            await asyncio.sleep(0.2)
        print("\nUna sola llamada receive()...")
        m1 = json.loads((await ws.receive()).data)["data"]["text"]
        print(f"receive() #1 devolvió: {m1!r}   (TCP habría podido devolver 'unodostres')")
        for n in (2, 3):
            m = json.loads((await ws.receive()).data)["data"]["text"]
            print(f"receive() #{n} devolvió: {m!r}")
        print("\nConclusión: 3 envíos = 3 mensajes; WebSocket conserva las fronteras.")


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("host"); ap.add_argument("puerto", type=int)
    ap.add_argument("--ca"); ap.add_argument("--insecure", action="store_true")
    ap.add_argument("--sin-tls", action="store_true")
    asyncio.run(main(ap.parse_args()))
