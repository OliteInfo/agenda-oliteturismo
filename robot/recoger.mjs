// ROBOT DE LA AGENDA DE OLITEINFO
// Cada mañana (GitHub Actions) lee las fuentes de robot/fuentes.json, se queda con los eventos
// de la Merindad de Olite que están completos, no han pasado y no se repiten, y escribe
// docs/eventos.json, que es lo que lee la app. Coste cero: sin IA y sin servidores.
//
// Formatos que entiende (todos gratuitos y con datos ordenados):
//   tec    → agendas WordPress con The Events Calendar
//   ical   → calendarios iCal (el formato de Google Calendar)
//   jsonld → páginas de eventos con "etiquetas para Google" (schema.org Event)
// Las fuentes con tipo "explorar" se prueban solas y se apunta qué formato tienen.

import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import {
  PUEBLOS, buscarPueblo, categoriasDe, limpiar, recortar, horaNavarra, sumarDias, claveDuplicado,
} from './comun.mjs';

const DIAS_ADELANTE = 120;
const MAX_FICHAS = 40;
const RUTA_FUENTES = new URL('./fuentes.json', import.meta.url);
const RUTA_EVENTOS = new URL('../docs/eventos.json', import.meta.url);
const RUTA_INFORME = new URL('./informe.md', import.meta.url);
const RUTA_ICAL = new URL('../docs/eventos.ics', import.meta.url);
const AGENTE = 'Mozilla/5.0 (compatible; RobotAgendaOliteinfo/3.0; +https://oliteinfo.com)';

const huella = s => createHash('md5').update(String(s)).digest('hex').slice(0, 16);

async function getWeb(url) {
  return get(url);
}

async function get(url) {
  try {
    const r = await fetch(url, { headers: { 'User-Agent': AGENTE }, redirect: 'follow', signal: AbortSignal.timeout(25000) });
    return { ok: r.ok, text: r.ok ? await r.text() : '' };
  } catch {
    return { ok: false, text: '' };
  }
}

/* ---------- The Events Calendar ---------- */
async function leerTec(f, hoy, hasta) {
  const base = f.url.replace(/\/+$/, '');
  const out = [];
  for (let pag = 1; pag <= 20; pag++) {
    const r = await get(`${base}/wp-json/tribe/events/v1/events?start_date=${hoy}&end_date=${hasta}&per_page=50&page=${pag}`);
    if (!r.ok) break;
    let j;
    try { j = JSON.parse(r.text); } catch { break; }
    for (const e of j.events || []) {
      const v = e.venue && !Array.isArray(e.venue) ? e.venue : {};
      out.push({
        id: String(e.id), titulo: limpiar(e.title), inicio: e.start_date, fin: e.end_date || e.start_date,
        todoElDia: !!e.all_day, lugar: limpiar(v.venue), textosPueblo: [v.city, v.venue, v.address],
        descripcion: limpiar(e.description), enlace: e.url || '', precio: limpiar(e.cost),
      });
    }
    if (!j.total_pages || pag >= j.total_pages) break;
  }
  return out;
}

/* ---------- iCal ---------- */
function fechaIcal(v) {
  v = String(v || '').trim();
  if (/^\d{8}$/.test(v)) return { s: `${v.slice(0, 4)}-${v.slice(4, 6)}-${v.slice(6, 8)} 00:00:00`, dia: true };
  const m = v.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z?)$/);
  if (!m) return null;
  if (m[7] === 'Z') return { s: horaNavarra(new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]))), dia: false };
  return { s: `${m[1]}-${m[2]}-${m[3]} ${m[4]}:${m[5]}:${m[6]}`, dia: false };
}
const textoIcal = s => String(s || '').replace(/\\n/gi, ' ').replace(/\\,/g, ',').replace(/\\;/g, ';').replace(/\\\\/g, '\\');

async function leerIcal(f) {
  const r = await get(f.url);
  if (!r.ok || !r.text.includes('BEGIN:VCALENDAR')) return [];
  const lineas = r.text.replace(/\r?\n[ \t]/g, '').split(/\r?\n/);
  const out = [];
  let c = null;
  for (const l of lineas) {
    if (l === 'BEGIN:VEVENT') c = {};
    else if (l === 'END:VEVENT') {
      if (c && c.SUMMARY && c.DTSTART) {
        const a = fechaIcal(c.DTSTART);
        if (a) {
          const b = c.DTEND ? fechaIcal(c.DTEND) : null;
          let fin = b ? b.s : a.s;
          if (a.dia) fin = (b && b.dia ? sumarDias(b.s, -1) : a.s.slice(0, 10)) + ' 23:59:59';
          const lugar = textoIcal(c.LOCATION);
          const titulo = limpiar(textoIcal(c.SUMMARY));
          out.push({
            id: c.UID || huella(titulo + a.s), titulo, inicio: a.s, fin, todoElDia: a.dia,
            lugar: lugar.split(',')[0].trim(), textosPueblo: [lugar],
            descripcion: limpiar(textoIcal(c.DESCRIPTION)), enlace: c.URL || '', precio: '',
            cancelado: /CANCELLED/i.test(c.STATUS || ''),
          });
        }
      }
      c = null;
    } else if (c) {
      const i = l.indexOf(':');
      if (i > 0) c[l.slice(0, i).split(';')[0]] = l.slice(i + 1);
    }
  }
  return out;
}

/* ---------- Etiquetas para Google (schema.org Event) ---------- */
function eventosJsonLd(html) {
  const out = [];
  const re = /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = re.exec(html))) {
    let datos;
    try { datos = JSON.parse(m[1].trim()); } catch { continue; }
    const pila = [datos];
    while (pila.length) {
      const x = pila.pop();
      if (!x || typeof x !== 'object') continue;
      if (Array.isArray(x)) { pila.push(...x); continue; }
      const tipo = [].concat(x['@type'] || []).join(' ');
      if (/Event\b/.test(tipo) && x.startDate) out.push(x);
      for (const k of ['@graph', 'subEvent', 'itemListElement', 'item']) if (x[k]) pila.push(x[k]);
    }
  }
  return out;
}

function fechaIso(v) {
  if (!v) return null;
  v = String(v).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return { s: v + ' 00:00:00', dia: true };
  if (!/([zZ]|[+-]\d{2}:?\d{2})$/.test(v)) {
    const m = v.match(/^(\d{4}-\d{2}-\d{2})[T ](\d{2}):(\d{2})/);
    return m ? { s: `${m[1]} ${m[2]}:${m[3]}:00`, dia: false } : null;
  }
  const d = new Date(v);
  return isNaN(d) ? null : { s: horaNavarra(d), dia: false };
}

function deJsonLd(x, pagina) {
  const a = fechaIso(x.startDate);
  if (!a) return null;
  const b = fechaIso(x.endDate);
  let fin = b ? b.s : a.s;
  if (a.dia && (!b || b.dia)) fin = fin.slice(0, 10) + ' 23:59:59';
  const loc = [].concat(x.location || [])[0] || {};
  const dir = typeof loc.address === 'string' ? loc.address
    : [loc.address?.streetAddress, loc.address?.addressLocality].filter(Boolean).join(', ');
  const oferta = [].concat(x.offers || [])[0];
  const precio = oferta && oferta.price != null && oferta.price !== '' ? (Number(oferta.price) === 0 ? 'Gratis' : oferta.price + ' €') : '';
  const titulo = limpiar(x.name);
  const lugar = limpiar(typeof loc === 'string' ? loc : loc.name);
  return {
    id: String(x.url || x['@id'] || huella(titulo + a.s)), titulo, inicio: a.s, fin, todoElDia: a.dia,
    lugar, textosPueblo: [lugar, dir], descripcion: limpiar(x.description),
    enlace: x.url || pagina, precio, cancelado: /Cancelled/i.test(String(x.eventStatus || '')),
  };
}

function enlacesFichas(html, url) {
  const origen = url.match(/^https?:\/\/[^/]+/)[0];
  const ruta = url.replace(/\/+$/, '');
  const out = new Set();
  const re = /href=["']([^"'#]+)["']/gi;
  let m;
  while ((m = re.exec(html))) {
    let u = m[1].trim();
    if (u.startsWith('/')) u = origen + u;
    if (!u.startsWith(ruta + '/') || u.replace(/\/+$/, '') === ruta) continue;
    if (/[?&]|\/(page|pagina|categoria|category|tag|etiqueta|feed|lista|list|mes|month|dia|day)\b|ical|\.(jpg|png|pdf)$/i.test(u.slice(ruta.length))) continue;
    out.add(u);
  }
  return [...out];
}

async function leerJsonLd(f) {
  const r = await get(f.url);
  if (!r.ok) return [];
  let crudos = eventosJsonLd(r.text).map(x => ({ x, pagina: f.url }));
  if (!crudos.length) {
    for (const u of enlacesFichas(r.text, f.url).slice(0, MAX_FICHAS)) {
      const p = await get(u);
      if (p.ok) crudos.push(...eventosJsonLd(p.text).map(x => ({ x, pagina: u })));
    }
  }
  const vistos = new Set();
  return crudos.map(o => deJsonLd(o.x, o.pagina)).filter(n => n && !vistos.has(n.id) && vistos.add(n.id));
}

/* ---------- Explorador: averigua qué formato tiene una web ---------- */
async function explorar(url) {
  const base = url.replace(/\/+$/, '');
  let responde = false;
  const get = async u => { const r = await getWeb(u); if (r.ok) responde = true; return r; };
  let r = await get(`${base}/wp-json/tribe/events/v1/events?per_page=5`);
  if (r.ok) {
    try {
      const j = JSON.parse(r.text);
      if (j.events) return { tipo: 'tec', url: base, nota: `Agenda con datos ordenados (${j.total ?? j.events.length} eventos próximos)` };
    } catch {}
  }
  for (const p of ['/?ical=1', '/eventos/?ical=1', '/events/?ical=1', '/agenda/?ical=1', '/calendario/?ical=1']) {
    r = await get(base + p);
    if (r.ok && r.text.includes('BEGIN:VCALENDAR')) return { tipo: 'ical', url: base + p, nota: 'Calendario iCal' };
  }
  const conEnlaces = [];
  for (const p of ['', '/eventos', '/agenda', '/events', '/actividades', '/es/agenda', '/es/eventos', '/agenda-cultural']) {
    r = await get(base + p);
    if (!r.ok) continue;
    const n = eventosJsonLd(r.text).length;
    if (n) return { tipo: 'jsonld', url: base + p, nota: `Página con ${n} eventos con etiquetas para Google` };
    if (p) conEnlaces.push({ url: base + p, html: r.text });
  }
  for (const c of conEnlaces) {
    for (const u of enlacesFichas(c.html, c.url).slice(0, 5)) {
      const f = await get(u);
      if (f.ok && eventosJsonLd(f.text).length) return { tipo: 'jsonld', url: c.url, nota: 'Fichas de evento con etiquetas para Google' };
    }
  }
  if (!responde) return { tipo: 'explorar', url: base, nota: 'La web no responde; se volverá a probar mañana' };
  return { tipo: 'sin datos', url: base, nota: 'Sin eventos en formato ordenado' };
}

/* ---------- Validar y dejar cada evento listo para la app ---------- */
function preparar(n, f, ahora, limite) {
  const titulo = limpiar(n.titulo);
  if (!titulo) return { motivo: 'sin título' };
  if (n.cancelado) return { motivo: 'cancelado' };
  const pueblo = buscarPueblo([...(n.textosPueblo || []), n.lugar, titulo, n.descripcion]) || f.pueblo || '';
  if (!PUEBLOS[pueblo]) return { motivo: 'fuera de la merindad o sin pueblo claro' };
  if (!/^\d{4}-\d{2}-\d{2}/.test(n.inicio || '')) return { motivo: 'fecha no válida' };
  const fin = n.fin || n.inicio;
  if (fin < ahora) return { motivo: 'ya ha pasado' };
  if (n.inicio.slice(0, 10) > limite) return { motivo: 'demasiado lejano' };
  return {
    ev: {
      id: huella(f.nombre + '|' + n.id), fuente: f.nombre, fuenteUrl: f.url,
      titulo, inicio: n.inicio, fin, todoElDia: !!n.todoElDia,
      lugar: limpiar(n.lugar), pueblo, puebloNombre: PUEBLOS[pueblo].nombre,
      categorias: categoriasDe(titulo + ' ' + (n.descripcion || '')),
      precio: limpiar(n.precio), descripcion: recortar(limpiar(n.descripcion), 300),
      enlace: n.enlace || f.url,
    },
  };
}

/* ---------- La agenda en formato iCal, para calendarios y plugins como ICS Calendar ---------- */
function calendarioIcal(eventos, ahora) {
  const txt = s => String(s || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
  const plegar = l => { const out = []; while (l.length > 74) { out.push(l.slice(0, 74)); l = ' ' + l.slice(74); } out.push(l); return out.join('\r\n'); };
  const compacto = f => f.replace(/[-: ]/g, '').replace(/^(\d{8})(\d{6})$/, '$1T$2');
  const sello = new Date().toISOString().replace(/[-:]/g, '').slice(0, 15) + 'Z';
  const l = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Oliteinfo//Agenda de Olite//ES', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    'X-WR-CALNAME:Agenda Olite', 'X-WR-TIMEZONE:Europe/Madrid',
    'BEGIN:VTIMEZONE', 'TZID:Europe/Madrid',
    'BEGIN:DAYLIGHT', 'TZOFFSETFROM:+0100', 'TZOFFSETTO:+0200', 'TZNAME:CEST', 'DTSTART:19700329T020000', 'RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU', 'END:DAYLIGHT',
    'BEGIN:STANDARD', 'TZOFFSETFROM:+0200', 'TZOFFSETTO:+0100', 'TZNAME:CET', 'DTSTART:19701025T030000', 'RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU', 'END:STANDARD',
    'END:VTIMEZONE',
  ];
  for (const ev of eventos) {
    l.push('BEGIN:VEVENT', `UID:${ev.id}@agenda-oliteinfo`, `DTSTAMP:${sello}`);
    if (ev.todoElDia) {
      l.push(`DTSTART;VALUE=DATE:${ev.inicio.slice(0, 10).replace(/-/g, '')}`, `DTEND;VALUE=DATE:${sumarDias(ev.fin, 1).replace(/-/g, '')}`);
    } else {
      l.push(`DTSTART;TZID=Europe/Madrid:${compacto(ev.inicio)}`);
      if (ev.fin > ev.inicio) l.push(`DTEND;TZID=Europe/Madrid:${compacto(ev.fin)}`);
    }
    const lugar = ev.lugar && ev.lugar !== ev.puebloNombre ? `${ev.lugar}, ${ev.puebloNombre}` : ev.puebloNombre;
    const desc = [ev.descripcion, ev.precio ? 'Precio: ' + ev.precio : '', `Fuente: ${ev.fuente}. Comprueba fecha, hora y precio con el organizador.`].filter(Boolean).join('\n\n');
    l.push(`SUMMARY:${txt(ev.titulo)}`, `LOCATION:${txt(lugar)}`, `DESCRIPTION:${txt(desc)}`, `URL:${ev.enlace}`, `CATEGORIES:${ev.categorias.join(',')}`, 'END:VEVENT');
  }
  l.push('END:VCALENDAR');
  return l.map(plegar).join('\r\n') + '\r\n';
}

/* ---------- Principal ---------- */
const fuentes = JSON.parse(await readFile(RUTA_FUENTES, 'utf8'));
const ahora = horaNavarra();
const hoy = ahora.slice(0, 10);
const limite = sumarDias(hoy, DIAS_ADELANTE);
const informe = [`# Informe del robot\n\nÚltima ejecución: ${ahora} (hora de Navarra)\n`, '| Fuente | Tipo | Leídos | Publicados | Descartados | Nota |', '|---|---|---|---|---|---|'];

// 1. Explorar las webs nuevas y apuntar su formato en fuentes.json.
let cambios = false;
for (const f of fuentes) {
  if (f.tipo === 'sin datos' && hoy.endsWith('-01')) f.tipo = 'explorar'; // el día 1 de cada mes se vuelven a probar
  if (f.tipo !== 'explorar') continue;
  const res = await explorar(f.url);
  Object.assign(f, { tipo: res.tipo, url: res.tipo === 'explorar' ? f.url : res.url, nota: `${res.nota} (${hoy})`, activa: ['tec', 'ical', 'jsonld'].includes(res.tipo) });
  cambios = true;
  console.log(`Explorada ${f.nombre}: ${res.nota}`);
}
if (cambios) await writeFile(RUTA_FUENTES, JSON.stringify(fuentes, null, 2) + '\n');

// 2. Leer las fuentes activas, por orden: si un evento se repite, se queda el de la fuente que va antes.
const eventos = [];
const ya = new Set();
for (const f of fuentes.filter(f => f.activa && ['tec', 'ical', 'jsonld'].includes(f.tipo))) {
  let lista = [], nota = '';
  try {
    lista = f.tipo === 'tec' ? await leerTec(f, hoy, limite) : f.tipo === 'ical' ? await leerIcal(f) : await leerJsonLd(f);
  } catch (e) {
    nota = 'Error: ' + e.message;
  }
  let ok = 0;
  const motivos = {};
  for (const n of lista) {
    const r = preparar(n, f, ahora, limite);
    if (!r.ev) { motivos[r.motivo] = (motivos[r.motivo] || 0) + 1; continue; }
    const k = claveDuplicado(r.ev);
    if (ya.has(k)) { motivos.repetido = (motivos.repetido || 0) + 1; continue; }
    ya.add(k);
    eventos.push(r.ev);
    ok++;
  }
  const desc = Object.entries(motivos).map(([m, c]) => `${m}: ${c}`).join(', ') || '0';
  informe.push(`| ${f.nombre} | ${f.tipo} | ${lista.length} | ${ok} | ${desc} | ${nota || (lista.length ? '' : 'Sin eventos leídos')} |`);
  console.log(`${f.nombre}: ${lista.length} leídos, ${ok} válidos.`);
}

eventos.sort((a, b) => a.inicio.localeCompare(b.inicio));
await writeFile(RUTA_EVENTOS, JSON.stringify({ generado: ahora, total: eventos.length, eventos }, null, 1) + '\n');
await writeFile(RUTA_ICAL, calendarioIcal(eventos, ahora));
informe.push(`\nTotal en la agenda: ${eventos.length} eventos.\n`);
const noActivas = fuentes.filter(f => !f.activa);
if (noActivas.length) informe.push('Fuentes no activas: ' + noActivas.map(f => `${f.nombre} (${f.nota || f.tipo})`).join('; ') + '\n');
await writeFile(RUTA_INFORME, informe.join('\n'));
console.log(`Agenda actualizada: ${eventos.length} eventos.`);
