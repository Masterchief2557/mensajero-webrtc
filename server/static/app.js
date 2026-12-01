'use strict';
/* Cliente web del Mensajero WebRTC (JavaScript puro, sin frameworks).
 * Módulos lógicos: señalización (WebSocket) · conexión entre pares (RTCPeerConnection,
 * "perfect negotiation") · medios (getUserMedia) · chat · transferencia de archivos (DataChannel). */

const $ = (id) => document.getElementById(id);
const CHUNK = 16 * 1024;          // 16 KiB: tamaño interoperable entre navegadores
const BUFFER_ALTO = 1024 * 1024;  // pausar envío si bufferedAmount supera 1 MiB
const BUFFER_BAJO = 256 * 1024;   // reanudar cuando baje de 256 KiB

const S = {
  ws: null, miId: null, nombre: '', iceServers: [],
  par: null,                       // {id, name, node}
  pc: null, polite: false, iniciador: false,
  makingOffer: false, ignoreOffer: false, settingRemoteAnswer: false,
  dcChat: null, dcArch: null,
  localStream: null, senders: [], enLlamada: false, remoteStream: null,
  micOn: true, camOn: true,
  cola: Promise.resolve(),         // serializa offer/answer/candidate
  colaEnvio: Promise.resolve(),    // serializa envío de archivos
  entrante: null,                  // transferencia en curso (recibiendo)
};

/* ------------------------------------------------------------------ utilidades UI */
function aviso(tipo, texto) {
  const d = document.createElement('div');
  d.className = 'aviso ' + tipo;
  const s = document.createElement('span'); s.textContent = texto;
  const b = document.createElement('button'); b.textContent = '✕'; b.onclick = () => d.remove();
  d.append(s, b); $('avisos').append(d);
  if (tipo !== 'error') setTimeout(() => d.remove(), 8000);
}
function sistema(texto) { pintarMensaje(null, texto, '', 'sis'); }
function pintarMensaje(quien, texto, via, clase) {
  const d = document.createElement('div');
  d.className = 'msg ' + (clase || '');
  if (quien) {
    const m = document.createElement('div'); m.className = 'meta';
    m.textContent = `${quien} · ${new Date().toLocaleTimeString()} · vía ${via}`;
    d.append(m);
  }
  const t = document.createElement('div'); t.textContent = texto; d.append(t);
  $('mensajes').append(d); $('mensajes').scrollTop = $('mensajes').scrollHeight;
}
function fmtBytes(n) {
  if (n < 1024) return n + ' B';
  if (n < 1048576) return (n / 1024).toFixed(1) + ' KiB';
  return (n / 1048576).toFixed(1) + ' MiB';
}
async function sha256(buf) {
  const h = await crypto.subtle.digest('SHA-256', buf);
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
function actualizarUI() {
  const hayPar = !!S.par;
  const p2p = S.pc && S.pc.connectionState === 'connected';
  $('punto').className = 'punto ' + (hayPar ? 'on' : 'off');
  $('estadoPar').textContent = hayPar
    ? `${S.par.name} (${S.par.node}) conectado${p2p ? ' · P2P activo' : ' · negociando P2P…'}`
    : 'Otro extremo: desconectado';
  $('btnLlamar').disabled = !hayPar || S.enLlamada;
  $('btnColgar').disabled = !S.enLlamada;
  $('btnMic').disabled = !S.enLlamada || !!S.sinMic;
  $('btnCam').disabled = !S.enLlamada;
}

/* ------------------------------------------------------------------ señalización */
function enviarSenal(type, data) {
  if (!S.ws || S.ws.readyState !== WebSocket.OPEN || !S.par) return false;
  S.ws.send(JSON.stringify({ type, to: S.par.id, data }));
  return true;
}

async function conectar() {
  S.nombre = $('nombre').value.trim() || 'Usuario';
  const sala = $('sala').value.trim() || 'sala1';
  try {
    const cfg = await (await fetch('/config')).json();
    S.iceServers = cfg.iceServers; $('nodo').textContent = 'Nodo ' + cfg.node;
  } catch (e) { aviso('error', 'No se pudo leer /config del servidor'); return; }

  if (S.ws) { S.ws.onclose = null; try { S.ws.close(); } catch (e) { /* nada */ } }
  const url = (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws';
  S.ws = new WebSocket(url);
  S.ws.onopen = () => S.ws.send(JSON.stringify({ type: 'join', room: sala, name: S.nombre }));
  S.ws.onmessage = (ev) => alMensaje(JSON.parse(ev.data));
  S.ws.onclose = () => {
    aviso('error', 'Se perdió la conexión con el servidor de señalización.');
    cerrarPar(false);
    $('app').hidden = true; $('entrada').hidden = false;
  };
  S.ws.onerror = () => aviso('error', 'Error de WebSocket. ¿Aceptaste el certificado de este nodo?');
  $('btnConectar').disabled = true;
}

function alMensaje(m) {
  switch (m.type) {
    case 'joined':
      S.miId = m.id; $('entrada').hidden = true; $('app').hidden = false; $('btnConectar').disabled = false;
      sistema(`Conectado al nodo ${m.node} como ${S.nombre}`);
      if (m.peers.length) fijarPar(m.peers[0]);
      break;
    case 'peer-joined': fijarPar(m.peer); break;
    case 'peer-left':
      if (S.par && S.par.id === m.id) {
        aviso('warn', `${S.par.name} se desconectó.`); sistema(`${S.par.name} se desconectó`);
        cerrarPar(true);
      }
      break;
    case 'offer': case 'answer': case 'candidate':
      S.cola = S.cola.then(() => (m.type === 'candidate' ? onCandidato(m.data) : onDescripcion(m.data)))
        .catch((e) => console.error('señalización', e));
      break;
    case 'chat': pintarMensaje(m.data.name || 'Otro', m.data.text, 'servidor'); break;
    case 'call-invite':
      if (!S.enLlamada) { $('invitacion').hidden = false; sistema('Llamada entrante'); }
      break;
    case 'call-reject': aviso('info', 'El otro extremo rechazó la llamada.'); colgar(false); break;
    case 'bye': aviso('info', 'El otro extremo terminó la llamada.'); colgar(false); break;
    case 'error': aviso('error', 'Servidor: ' + m.message); $('btnConectar').disabled = false; break;
  }
}

/* ------------------------------------------------------------------ conexión entre pares */
function fijarPar(p) {
  if (S.par && S.par.id === p.id) return;
  S.par = p; sistema(`${p.name} está en la sala (nodo ${p.node})`);
  crearConexion();
  actualizarUI();
}

function crearConexion() {
  if (S.pc) return;
  // Rol determinista: el id menor inicia; el otro es "polite" (perfect negotiation).
  S.iniciador = S.miId < S.par.id; S.polite = !S.iniciador;
  const pc = new RTCPeerConnection({ iceServers: S.iceServers });
  S.pc = pc;
  S.remoteStream = new MediaStream();
  $('vRemoto').srcObject = S.remoteStream;

  pc.onicecandidate = ({ candidate }) => { if (candidate) enviarSenal('candidate', candidate.toJSON()); };
  pc.onnegotiationneeded = async () => {
    try {
      S.makingOffer = true;
      await pc.setLocalDescription();
      enviarSenal(pc.localDescription.type, pc.localDescription.toJSON());
    } catch (e) { console.error(e); } finally { S.makingOffer = false; }
  };
  pc.ontrack = ({ track }) => {
    // Cada llamada crea pistas nuevas: se descartan las anteriores del mismo tipo para que el
    // reproductor no se quede con una pista vieja (imagen congelada) en llamadas posteriores.
    S.remoteStream.getTracks().filter((t) => t.kind === track.kind && t !== track)
      .forEach((t) => S.remoteStream.removeTrack(t));
    if (!S.remoteStream.getTracks().includes(track)) S.remoteStream.addTrack(track);
    $('etRemoto').textContent = S.par ? S.par.name : '';
    $('vRemoto').srcObject = S.remoteStream;
    $('vRemoto').play().catch(() => { /* el navegador lo reanuda al interactuar */ });
  };
  pc.onconnectionstatechange = () => {
    actualizarUI();
    if (pc.connectionState === 'failed') { aviso('warn', 'Conexión P2P fallida; reintentando ICE…'); pc.restartIce(); }
    if (pc.connectionState === 'disconnected') aviso('warn', 'Conexión P2P inestable…');
  };
  pc.ondatachannel = ({ channel }) => asignarCanal(channel);

  if (S.iniciador) {
    asignarCanal(pc.createDataChannel('chat'));
    asignarCanal(pc.createDataChannel('archivos'));
  }
}

function asignarCanal(dc) {
  if (dc.label === 'chat') {
    S.dcChat = dc;
    dc.onopen = () => sistema('Canal de chat P2P abierto');
    dc.onmessage = (ev) => { const m = JSON.parse(ev.data); pintarMensaje(m.name, m.text, 'P2P'); };
  } else if (dc.label === 'archivos') {
    S.dcArch = dc; dc.binaryType = 'arraybuffer'; dc.bufferedAmountLowThreshold = BUFFER_BAJO;
    dc.onopen = () => sistema('Canal de archivos P2P abierto');
    dc.onmessage = (ev) => recibirDatos(ev.data);
    dc.onclose = () => {
      if (S.entrante) { falloTransferencia(S.entrante, 'Archivo interrumpido: el canal se cerró'); S.entrante = null; }
    };
  }
}

async function onDescripcion(desc) {
  const pc = S.pc; if (!pc) return;
  const listo = !S.makingOffer && (pc.signalingState === 'stable' || S.settingRemoteAnswer);
  const colision = desc.type === 'offer' && !listo;
  S.ignoreOffer = !S.polite && colision;
  if (S.ignoreOffer) return;
  S.settingRemoteAnswer = desc.type === 'answer';
  await pc.setRemoteDescription(desc);
  S.settingRemoteAnswer = false;
  if (desc.type === 'offer') {
    await pc.setLocalDescription();
    enviarSenal(pc.localDescription.type, pc.localDescription.toJSON());
  }
}
async function onCandidato(c) {
  if (!S.pc) return;
  try { await S.pc.addIceCandidate(c); } catch (e) { if (!S.ignoreOffer) console.error(e); }
}

function cerrarPar(avisarFin) {
  colgar(false);
  for (const dc of [S.dcChat, S.dcArch]) { try { dc && dc.close(); } catch (e) { /* ya cerrado */ } }
  if (S.pc) { S.pc.onconnectionstatechange = null; S.pc.close(); }
  S.pc = null; S.dcChat = null; S.dcArch = null; S.par = null;
  S.makingOffer = S.ignoreOffer = S.settingRemoteAnswer = false;
  if (S.entrante) { falloTransferencia(S.entrante, 'Archivo interrumpido: el otro extremo se desconectó'); S.entrante = null; }
  $('vRemoto').srcObject = null; $('etRemoto').textContent = 'Sin llamada';
  actualizarUI();
}

/* ------------------------------------------------------------------ medios y llamada */
function textoErrorMedios(e) {
  switch (e.name) {
    case 'NotAllowedError': return 'Permiso de cámara/micrófono denegado. Habilítalo en el candado de la barra de direcciones.';
    case 'NotFoundError': return 'No se encontró cámara o micrófono en este equipo.';
    case 'NotReadableError': return 'La cámara/micrófono está siendo usada por otra aplicación o pestaña.';
    case 'OverconstrainedError': return 'La cámara no admite la resolución pedida.';
    default: return 'No se pudo acceder a los medios: ' + e.name;
  }
}
async function obtenerMedios() {
  if (!navigator.mediaDevices || !window.isSecureContext) {
    aviso('error', 'Contexto no seguro: abre la página con https:// (o localhost) para usar cámara y micrófono.');
    return false;
  }
  const alto = parseInt($('resolucion').value, 10), ancho = alto === 720 ? 1280 : 640;
  const video = { width: { ideal: ancho }, height: { ideal: alto }, frameRate: { ideal: 30 } };
  S.sinMic = false;
  try {
    S.localStream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true }, video });
  } catch (e) {
    // Sin micrófono (dañado, ausente o bloqueado): se reintenta solo con video.
    if (['NotFoundError', 'NotAllowedError', 'NotReadableError'].includes(e.name)) {
      try {
        S.localStream = await navigator.mediaDevices.getUserMedia({ video });
        S.sinMic = true;
        aviso('error', 'Micrófono no disponible (' + e.name + '): la llamada continúa solo con video.');
      } catch (e2) { aviso('error', textoErrorMedios(e2)); return false; }
    } else { aviso('error', textoErrorMedios(e)); return false; }
  }
  $('vLocal').srcObject = S.localStream;
  S.micOn = !S.sinMic; S.camOn = true;
  $('btnMic').textContent = S.sinMic ? '🎤 Sin micrófono' : '🎤 Silenciar'; $('btnCam').textContent = '📷 Apagar cámara';
  return true;
}
async function agregarPistas() {
  const alto = parseInt($('resolucion').value, 10);
  for (const track of S.localStream.getTracks()) {
    const sender = S.pc.addTrack(track, S.localStream);
    S.senders.push(sender);
    if (track.kind === 'video') {            // limitar tasa de bits (mejor esfuerzo)
      try {
        const p = sender.getParameters();
        if (!p.encodings || !p.encodings.length) p.encodings = [{}];
        p.encodings[0].maxBitrate = alto === 720 ? 2000000 : 1000000;
        await sender.setParameters(p);
      } catch (e) { console.warn('setParameters', e.name); }
    }
  }
  S.enLlamada = true; actualizarUI();
}
async function iniciarLlamada() {
  if (!S.par || !S.pc) return;
  if (!(await obtenerMedios())) return;
  enviarSenal('call-invite', null);
  await agregarPistas();
  sistema('Llamando…');
}
async function contestar() {
  $('invitacion').hidden = true;
  if (!(await obtenerMedios())) { enviarSenal('call-reject', null); return; }
  await agregarPistas();
  sistema('Llamada en curso');
}
function rechazar() { $('invitacion').hidden = true; enviarSenal('call-reject', null); }
function colgar(avisarAlOtro) {
  $('invitacion').hidden = true;
  if (avisarAlOtro && S.par) enviarSenal('bye', null);
  if (S.pc) for (const s of S.senders) { try { S.pc.removeTrack(s); } catch (e) { /* sin sender */ } }
  S.senders = [];
  if (S.localStream) S.localStream.getTracks().forEach((t) => t.stop());
  S.localStream = null; $('vLocal').srcObject = null;
  if (S.remoteStream) S.remoteStream.getTracks().forEach((t) => S.remoteStream.removeTrack(t));   // quita la imagen congelada
  if ($('etRemoto')) $('etRemoto').textContent = 'Sin llamada';
  S.enLlamada = false; actualizarUI();
}
function alternarMic() {
  if (!S.localStream) return;
  S.micOn = !S.micOn; S.localStream.getAudioTracks().forEach((t) => (t.enabled = S.micOn));
  $('btnMic').textContent = S.micOn ? '🎤 Silenciar' : '🔇 Activar micrófono';
}
function alternarCam() {
  if (!S.localStream) return;
  S.camOn = !S.camOn; S.localStream.getVideoTracks().forEach((t) => (t.enabled = S.camOn));
  $('btnCam').textContent = S.camOn ? '📷 Apagar cámara' : '🚫 Encender cámara';
}

/* ------------------------------------------------------------------ chat */
function enviarChat() {
  const texto = $('texto').value.trim(); if (!texto) return;
  if (!S.par) { aviso('warn', 'No hay nadie conectado en la sala.'); return; }
  const m = { name: S.nombre, text: texto };
  if (S.dcChat && S.dcChat.readyState === 'open') { S.dcChat.send(JSON.stringify(m)); pintarMensaje('Tú', texto, 'P2P', 'yo'); }
  else if (enviarSenal('chat', m)) pintarMensaje('Tú', texto, 'servidor', 'yo');
  else aviso('error', 'No se pudo enviar el mensaje.');
  $('texto').value = '';
}

/* ------------------------------------------------------------------ archivos */
function crearItem(nombre, tam, dir) {
  const d = document.createElement('div'); d.className = 'tr';
  const t = document.createElement('div'); t.textContent = `${dir} ${nombre} (${fmtBytes(tam)})`;
  const p = document.createElement('progress'); p.max = Math.max(tam, 1); p.value = 0;
  const e = document.createElement('div'); e.className = 'estado-tr'; e.textContent = 'Preparando…';
  d.append(t, p, e); $('transferencias').append(d);
  return { d, p, e, nombre, tam };
}
function falloTransferencia(it, texto) { it.d.classList.add('error'); it.e.textContent = '⚠ ' + texto; it.e.className = 'bad'; aviso('error', texto); }

function esperarBufferBajo(dc) {
  return new Promise((ok, fallo) => {
    const alBajar = () => { limpiar(); ok(); };
    const alCerrar = () => { limpiar(); fallo(new Error('Canal cerrado')); };
    const limpiar = () => { dc.removeEventListener('bufferedamountlow', alBajar); dc.removeEventListener('close', alCerrar); };
    dc.addEventListener('bufferedamountlow', alBajar); dc.addEventListener('close', alCerrar);
  });
}
async function enviarArchivo(file) {
  const it = crearItem(file.name, file.size, '⬆');
  const dc = S.dcArch;
  if (!dc || dc.readyState !== 'open') { falloTransferencia(it, 'Canal de archivos no disponible (espera la conexión P2P).'); return; }
  try {
    it.e.textContent = 'Calculando huella SHA-256…';
    const buf = await file.arrayBuffer();
    const hash = await sha256(buf);
    const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    dc.send(JSON.stringify({ kind: 'meta', id, name: file.name, size: file.size, mime: file.type || 'application/octet-stream', sha256: hash }));
    let off = 0;
    while (off < buf.byteLength) {
      if (dc.readyState !== 'open') throw new Error('Conexión interrumpida');
      if (dc.bufferedAmount > BUFFER_ALTO) await esperarBufferBajo(dc);   // control de flujo
      const parte = buf.slice(off, off + CHUNK);
      dc.send(parte); off += parte.byteLength;
      it.p.value = off; it.e.textContent = `Enviando ${Math.round((off / buf.byteLength) * 100)} %`;
    }
    dc.send(JSON.stringify({ kind: 'end', id }));
    it.e.textContent = 'Enviado ✓ (SHA-256 ' + hash.slice(0, 12) + '…)'; it.e.className = 'ok';
  } catch (e) { falloTransferencia(it, 'Archivo interrumpido: ' + e.message); }
}

async function recibirDatos(d) {
  if (typeof d === 'string') {
    const m = JSON.parse(d);
    if (m.kind === 'meta') {
      const it = crearItem(m.name, m.size, '⬇'); it.e.textContent = 'Recibiendo…';
      S.entrante = Object.assign(it, { meta: m, partes: [], recibido: 0 });
    } else if (m.kind === 'end' && S.entrante) {
      const t = S.entrante; S.entrante = null; await finalizarRecepcion(t);
    }
    return;
  }
  const t = S.entrante; if (!t) return;
  t.partes.push(d); t.recibido += d.byteLength; t.p.value = t.recibido;
  t.e.textContent = `Recibiendo ${Math.round((t.recibido / Math.max(t.meta.size, 1)) * 100)} %`;
}
async function finalizarRecepcion(t) {
  const blob = new Blob(t.partes, { type: t.meta.mime });
  if (blob.size !== t.meta.size) { falloTransferencia(t, `Tamaño incorrecto (${blob.size} ≠ ${t.meta.size})`); return; }
  t.e.textContent = 'Verificando integridad…';
  const hash = await sha256(await blob.arrayBuffer());
  if (hash !== t.meta.sha256) { falloTransferencia(t, 'Integridad fallida: el SHA-256 no coincide'); return; }
  t.e.textContent = 'Recibido ✓ SHA-256 verificado'; t.e.className = 'ok';
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a'); a.href = url; a.download = t.meta.name; a.textContent = '💾 Descargar ' + t.meta.name;
  t.d.append(a);
  const tipo = t.meta.mime.split('/')[0];
  if (tipo === 'image') { const i = document.createElement('img'); i.src = url; t.d.append(i); }
  else if (tipo === 'audio') { const au = document.createElement('audio'); au.controls = true; au.src = url; t.d.append(au); }
  else if (tipo === 'video') { const v = document.createElement('video'); v.controls = true; v.src = url; t.d.append(v); }
}

/* ------------------------------------------------------------------ eventos */
$('btnConectar').onclick = conectar;
$('btnLlamar').onclick = iniciarLlamada;
$('btnColgar').onclick = () => { colgar(true); sistema('Llamada finalizada'); };
$('btnContestar').onclick = contestar;
$('btnRechazar').onclick = rechazar;
$('btnMic').onclick = alternarMic;
$('btnCam').onclick = alternarCam;
$('btnEnviar').onclick = enviarChat;
$('texto').onkeydown = (e) => { if (e.key === 'Enter') enviarChat(); };
$('archivo').onchange = (e) => {
  for (const f of e.target.files) S.colaEnvio = S.colaEnvio.then(() => enviarArchivo(f));
  e.target.value = '';
};
window.addEventListener('beforeunload', () => { try { S.ws && S.ws.close(); } catch (e) { /* nada */ } });
