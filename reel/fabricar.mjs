// Fabrica el vídeo semanal a partir de docs/eventos.json. Hay dos tipos:
//   semana → «Esta semana en Olite»: de hoy al domingo (pensado para los lunes), hasta 2 planes por día
//   finde  → «Este finde en Olite»: de viernes a domingo (pensado para los viernes), hasta 3 planes por día
// El tipo se elige con la variable TIPO; si no se indica, los lunes es «semana» y el resto de días «finde».
// Dibuja la plantilla fotograma a fotograma
// con un navegador sin pantalla, monta el MP4 con ffmpeg y prepara el texto de la publicación.

import { readFile, writeFile, mkdir, rm, readdir, appendFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { chromium } from 'playwright';
import { horaNavarra, sumarDias } from '../robot/comun.mjs';

const RAIZ = new URL('..', import.meta.url).pathname;
const FPS = Number(process.env.FPS) || 30;
const config = JSON.parse(await readFile(RAIZ + 'reel/config.json', 'utf8'));
const { eventos } = JSON.parse(await readFile(RAIZ + 'docs/eventos.json', 'utf8'));

async function salida(clave, valor) {
  if (process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT, `${clave}=${valor}\n`);
}

/* ---------- 1. Los planes del periodo ---------- */
const hoy = horaNavarra().slice(0, 10);
const diaSemana = f => new Date(f + 'T12:00:00Z').getUTCDay(); // 0 domingo … 6 sábado
const dow = diaSemana(hoy);
const TIPO = process.env.TIPO === 'semana' || process.env.TIPO === 'finde' ? process.env.TIPO : (dow === 1 ? 'semana' : 'finde');

let fechas;
if (TIPO === 'semana') {
  // De hoy al domingo siguiente (el lunes, la semana entera).
  const hastaDomingo = (7 - dow) % 7;
  fechas = Array.from({ length: hastaDomingo + 1 }, (_, i) => sumarDias(hoy, i));
} else {
  const viernes = [5, 6, 0].includes(dow) ? sumarDias(hoy, dow === 0 ? -2 : 5 - dow) : sumarDias(hoy, 5 - dow);
  fechas = [0, 1, 2].map(i => sumarDias(viernes, i));
}
const porDia = TIPO === 'semana' ? (config.eventosPorDiaSemana || 2) : (config.eventosPorDia || 3);
const TITULO = TIPO === 'semana' ? 'Esta semana en Olite' : 'Este finde en Olite';
const NOMBRES_DIA = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];

const hora = ev => ev.todoElDia ? 'Todo el día' : ev.inicio.slice(11, 16).replace(/^0/, '');
const lugar = ev => ev.lugar && ev.lugar !== ev.puebloNombre ? `${ev.lugar}, ${ev.puebloNombre}` : ev.puebloNombre;
const corto = (s, n) => s.length > n ? s.slice(0, n - 1).replace(/\s+\S*$/, '') + '…' : s;
const usados = new Set();

const dias = fechas.map((fecha, i) => {
  // Cada evento sale una sola vez: el día que empieza, o el primer día si ya estaba en marcha.
  const delDia = eventos.filter(ev => {
    if (usados.has(ev.id)) return false;
    const ini = ev.inicio.slice(0, 10), fin = ev.fin.slice(0, 10);
    return ini === fecha || (i === 0 && ini < fecha && fin >= fecha);
  }).sort((a, b) => (a.pueblo === 'olite' ? 0 : 1) - (b.pueblo === 'olite' ? 0 : 1) || a.inicio.localeCompare(b.inicio));
  delDia.forEach(ev => usados.add(ev.id));
  const elegidos = delDia.slice(0, porDia).sort((a, b) => a.inicio.localeCompare(b.inicio));
  const nombre = NOMBRES_DIA[diaSemana(fecha)];
  return {
    fecha, nombre: `${nombre} ${Number(fecha.slice(8, 10))}`, corto: nombre.slice(0, 3).toUpperCase(), todos: delDia,
    eventos: elegidos.map(ev => ({ hora: hora(ev), titulo: corto(ev.titulo, 60), lugar: corto(lugar(ev), 48) })),
    mas: Math.max(0, delDia.length - elegidos.length),
  };
}).filter(d => d.eventos.length);

if (!dias.length) {
  console.log(`No hay planes para «${TITULO}»: esta vez no se publica.`);
  await salida('hay_reel', 'false');
  process.exit(0);
}
console.log(`Tipo: ${TIPO} (${TITULO}), ${dias.length} días con planes.`);

/* ---------- 2. Dibujar los fotogramas y la portada ---------- */
const datos = { url: config.direccionVisible, dias, titulo: TITULO };
const tmp = '/tmp/fotogramas';
await rm(tmp, { recursive: true, force: true });
await mkdir(tmp, { recursive: true });
await mkdir(RAIZ + 'docs/media', { recursive: true });

const navegador = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
const pagina = await navegador.newPage({ viewport: { width: 1080, height: 1920 }, deviceScaleFactor: 1 });
await pagina.goto('file://' + RAIZ + 'reel/plantilla.html');
const total = await pagina.evaluate(d => window.preparar(d), datos);
const n = Math.ceil(total * FPS);
console.log(`Dibujando ${n} fotogramas (${total.toFixed(1)} s)…`);
for (let i = 0; i < n; i++) {
  await pagina.evaluate(t => window.dibujar(t), i / FPS);
  await pagina.screenshot({ path: `${tmp}/f${String(i).padStart(5, '0')}.jpg`, type: 'jpeg', quality: 92, clip: { x: 0, y: 0, width: 1080, height: 1920 } });
}
const fecha = hoy;
const portada = `media/portada-${fecha}.jpg`;
await pagina.evaluate(d => window.preparar(d, 'portada'), datos);
await pagina.evaluate(() => window.dibujar(0));
await pagina.screenshot({ path: RAIZ + 'docs/' + portada, type: 'jpeg', quality: 92, clip: { x: 0, y: 0, width: 1080, height: 1920 } });
await navegador.close();

/* ---------- 3. Montar el vídeo (H.264 con pista de audio silenciosa, como pide Instagram) ---------- */
const video = `media/reel-${fecha}.mp4`;
const ff = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-framerate', String(FPS), '-i', `${tmp}/f%05d.jpg`,
  '-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=stereo', '-shortest',
  '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-profile:v', 'high', '-crf', '20', '-r', String(FPS),
  '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', RAIZ + 'docs/' + video], { stdio: 'inherit' });
if (ff.status !== 0) throw new Error('ffmpeg ha fallado');

/* ---------- 4. Texto de la publicación ---------- */
let texto = (TIPO === 'semana' ? 'Planes para esta semana' : 'Planes para este fin de semana') + ' en Olite y su merindad:\n';
for (const d of dias) {
  texto += `\n${d.nombre.toUpperCase()}\n`;
  for (const ev of [...d.todos].sort((a, b) => a.inicio.localeCompare(b.inicio))) texto += `· ${hora(ev)} ${ev.titulo} (${ev.puebloNombre})\n`;
}
texto += '\nComprueba siempre fecha, hora y precio con el organizador.\nMás sobre Olite en oliteinfo.com\n\n' + config.hashtags;
if (texto.length > 2150) texto = texto.slice(0, 2000).replace(/\n[^\n]*$/, '') + '\n…\n\nMás sobre Olite en oliteinfo.com\n\n' + config.hashtags;

await writeFile(RAIZ + 'docs/media/ultimo.json', JSON.stringify({ fecha, video, portada, texto }, null, 2) + '\n');

// Se guardan solo los ocho últimos vídeos (unas cuatro semanas), para no llenar el repositorio.
const viejos = (await readdir(RAIZ + 'docs/media')).filter(f => /^(reel|portada)-\d{4}-\d{2}-\d{2}\./.test(f)).sort();
const antiguas = [...new Set(viejos.map(f => f.match(/\d{4}-\d{2}-\d{2}/)[0]))].sort().reverse().slice(8);
for (const f of viejos) if (antiguas.some(x => f.includes(x))) await rm(RAIZ + 'docs/media/' + f);

console.log(`Reel listo: docs/${video}`);
await salida('hay_reel', 'true');
