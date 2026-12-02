// Publica en Instagram el último reel fabricado (docs/media/ultimo.json), por la vía oficial de Meta.
// Necesita estas claves secretas en GitHub: IG_TOKEN (permiso de publicación) e IG_USER_ID (número de la cuenta).
// URL_PUBLICA es la dirección pública de la app (la pone el propio flujo de trabajo).
// Al terminar renueva el permiso, que caduca a los 60 días, y lo deja en /tmp/nuevo-token.txt.

import { readFile, writeFile } from 'node:fs/promises';

const RAIZ = new URL('..', import.meta.url).pathname;
const { IG_TOKEN, IG_USER_ID, URL_PUBLICA } = process.env;
const VERSION = process.env.IG_API_VERSION ? '/' + process.env.IG_API_VERSION : '';
const API = 'https://graph.instagram.com' + VERSION;
const espera = ms => new Promise(r => setTimeout(r, ms));

if (!IG_TOKEN || !IG_USER_ID) throw new Error('Faltan las claves IG_TOKEN o IG_USER_ID en los secretos del repositorio.');
const ultimo = JSON.parse(await readFile(RAIZ + 'docs/media/ultimo.json', 'utf8'));
const base = URL_PUBLICA.replace(/\/+$/, '') + '/';
const video = base + ultimo.video, portada = base + ultimo.portada;

async function llamar(metodo, ruta, datos = {}) {
  const url = new URL(API + ruta);
  const cuerpo = new URLSearchParams({ ...datos, access_token: IG_TOKEN });
  const r = metodo === 'GET'
    ? await fetch(url + '?' + cuerpo)
    : await fetch(url, { method: 'POST', body: cuerpo });
  const j = await r.json();
  if (!r.ok || j.error) throw new Error(`Instagram respondió ${r.status}: ${JSON.stringify(j.error || j)}`);
  return j;
}

// 1. Esperar a que el vídeo esté ya publicado en la web (GitHub Pages tarda un poco).
for (let i = 0; ; i++) {
  const r = await fetch(video, { method: 'HEAD' }).catch(() => null);
  if (r && r.ok) break;
  if (i > 40) throw new Error('El vídeo no aparece en ' + video);
  await espera(15000);
}

// 2. Crear la publicación, esperar a que Instagram procese el vídeo y publicarla.
const contenedor = await llamar('POST', `/${IG_USER_ID}/media`, {
  media_type: 'REELS', video_url: video, cover_url: portada, caption: ultimo.texto, share_to_feed: 'true',
});
for (let i = 0; ; i++) {
  await espera(15000);
  const { status_code } = await llamar('GET', `/${contenedor.id}`, { fields: 'status_code' });
  if (status_code === 'FINISHED') break;
  if (status_code === 'ERROR' || status_code === 'EXPIRED') throw new Error('Instagram no ha podido procesar el vídeo: ' + status_code);
  if (i > 40) throw new Error('Instagram tarda demasiado en procesar el vídeo.');
}
const publicado = await llamar('POST', `/${IG_USER_ID}/media_publish`, { creation_id: contenedor.id });
console.log('Reel publicado en Instagram. Identificador:', publicado.id);

// 3. Renovar el permiso para que no caduque nunca.
try {
  const r = await fetch(`https://graph.instagram.com/refresh_access_token?grant_type=ig_refresh_token&access_token=${encodeURIComponent(IG_TOKEN)}`);
  const j = await r.json();
  if (j.access_token) { await writeFile('/tmp/nuevo-token.txt', j.access_token); console.log('Permiso renovado.'); }
  else console.log('No se ha podido renovar el permiso:', JSON.stringify(j.error || j));
} catch (e) {
  console.log('No se ha podido renovar el permiso:', e.message);
}
