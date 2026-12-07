// Publica en Instagram el último vídeo fabricado (docs/media/ultimo.json), por la vía oficial de Meta:
// como historia, como reel o las dos cosas, según reel/config.json.
// Necesita dos secretos en GitHub: IG_TOKEN (el token generado en la app de Meta) e IG_USER_ID
// (el número de la cuenta de Instagram). URL_PUBLICA la pone el propio flujo de trabajo.
//
// Con SOLO_COMPROBAR=1 no publica nada: solo comprueba que el token funciona y muestra la cuenta.
//
// Sirve para los dos tipos de token de Meta: el del inicio de sesión unificado o de Facebook
// (empieza por EA… y no caduca) y el del inicio de sesión de Instagram (empieza por IG…).

import { readFile } from 'node:fs/promises';

const RAIZ = new URL('..', import.meta.url).pathname;
const IG_TOKEN = (process.env.IG_TOKEN || '').trim();
const IG_USER_ID = (process.env.IG_USER_ID || '').trim();
const VERSION = process.env.IG_API_VERSION || 'v27.0';
const espera = ms => new Promise(r => setTimeout(r, ms));

if (!IG_TOKEN || !IG_USER_ID) throw new Error('Faltan los secretos IG_TOKEN o IG_USER_ID en GitHub (Settings → Secrets and variables → Actions).');

const esInstagram = IG_TOKEN.startsWith('IG');
const API = esInstagram ? 'https://graph.instagram.com' : `https://graph.facebook.com/${VERSION}`;

async function llamar(metodo, ruta, datos = {}) {
  const parametros = new URLSearchParams({ ...datos, access_token: IG_TOKEN });
  const r = metodo === 'GET'
    ? await fetch(`${API}${ruta}?${parametros}`)
    : await fetch(`${API}${ruta}`, { method: 'POST', body: parametros });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) {
    const e = j.error || {};
    throw new Error(`Instagram respondió ${r.status}: ${e.message || JSON.stringify(j)}${e.code ? ' (código ' + e.code + ')' : ''}`);
  }
  return j;
}

// 1. Comprobar que el token funciona y es de la cuenta correcta.
const cuenta = await llamar('GET', `/${IG_USER_ID}`, { fields: 'username' });
console.log(`Conexión con Instagram correcta: cuenta @${cuenta.username} (${esInstagram ? 'token de Instagram' : 'token de Meta'}).`);
if (process.env.SOLO_COMPROBAR) process.exit(0);

// 2. Datos del último reel.
const ultimo = JSON.parse(await readFile(RAIZ + 'docs/media/ultimo.json', 'utf8'));
const base = String(process.env.URL_PUBLICA || '').replace(/\/+$/, '') + '/';
const video = base + ultimo.video, portada = base + ultimo.portada;

// 3. Esperar a que el vídeo esté publicado en la web (GitHub Pages tarda un poco).
for (let i = 0; ; i++) {
  const r = await fetch(video, { method: 'HEAD' }).catch(() => null);
  if (r && r.ok) break;
  if (i > 40) throw new Error('El vídeo no aparece en ' + video);
  await espera(15000);
}

// 4. Publicar según reel/config.json: como historia, como reel o las dos cosas.
const config = JSON.parse(await readFile(RAIZ + 'reel/config.json', 'utf8'));

async function publicar(nombre, datos) {
  const contenedor = await llamar('POST', `/${IG_USER_ID}/media`, datos);
  // Instagram procesa el vídeo antes de dejar publicarlo.
  for (let i = 0; ; i++) {
    await espera(15000);
    const { status_code } = await llamar('GET', `/${contenedor.id}`, { fields: 'status_code' });
    if (status_code === 'FINISHED') break;
    if (status_code === 'ERROR' || status_code === 'EXPIRED') throw new Error(`Instagram no ha podido procesar el vídeo (${nombre}): ${status_code}`);
    if (i > 40) throw new Error(`Instagram tarda demasiado en procesar el vídeo (${nombre}).`);
  }
  const publicado = await llamar('POST', `/${IG_USER_ID}/media_publish`, { creation_id: contenedor.id });
  console.log(`${nombre} publicado en Instagram. Identificador: ${publicado.id}`);
}

if (config.publicarHistoria !== false) {
  await publicar('Historia', { media_type: 'STORIES', video_url: video });
}
if (config.publicarReel) {
  await publicar('Reel', {
    media_type: 'REELS', video_url: video, cover_url: portada, caption: ultimo.texto,
    share_to_feed: config.reelEnFeed ? 'true' : 'false',
  });
}
