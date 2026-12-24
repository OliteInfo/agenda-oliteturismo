// ROBOT DE LA AGENDA DE OLITEINFO
// Cada mañana (GitHub Actions) lee las fuentes de robot/fuentes.json, se queda con los eventos
// de la Merindad de Olite que están completos, no han pasado y no se repiten, y escribe
// docs/eventos.json, que es lo que lee la app. Coste cero: sin IA y sin servidores.
//
// Formatos que entiende:
//   tec      → agendas WordPress con The Events Calendar (datos ordenados)
//   ical     → calendarios iCal (el formato de Google Calendar)
//   jsonld   → páginas de eventos con "etiquetas para Google" (schema.org Event)
//   noticias → noticias de webs WordPress; la IA gratuita de Google (Gemini) saca los eventos
//   pagina   → texto de una página de agenda o actividades; también lo lee la IA
//   texto    → texto pegado a mano en un archivo del repositorio (por ejemplo, copiado de una web
//              que no deja entrar al robot); también lo lee la IA
//   buzon    → las respuestas de un formulario de Google (la hoja publicada como CSV), donde se pegan
//              los mensajes de WhatsApp, carteles o bandos; cada mensaje lo lee la IA
// Las fuentes con tipo "explorar" se prueban solas y se apunta qué formato tienen.
// La IA solo se usa si existe el secreto GEMINI_API_KEY, y solo con textos nuevos o cambiados:
// lo ya leído se guarda en robot/cache-ia.json para no gastar cupo.

import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import {
  PUEBLOS, buscarPueblo, categoriasDe, limpiar, recortar, horaNavarra, sumarDias, claveDuplicado, mismoEvento,
} from './comun.mjs';

const DIAS_ADELANTE = 120;
const MAX_FICHAS = 40;
const RUTA_FUENTES = new URL('./fuentes.json', import.meta.url);
const RUTA_EVENTOS = new URL('../docs/eventos.json', import.meta.url);
const RUTA_INFORME = new URL('./informe.md', import.meta.url);
const RUTA_ICAL = new URL('../docs/eventos.ics', import.meta.url);
const RUTA_CACHE = new URL('./cache-ia.json', import.meta.url);
const GEMINI_KEY = process.env.GEMINI_API_KEY || '';
const DIAS_NOTICIAS = 45;       // noticias publicadas o cambiadas en los últimos días
const MAX_LLAMADAS_IA = 40;     // tope de consultas a la IA por ejecución (cupo gratuito)
const PAUSA_IA = 6000;          // milisegundos entre consultas, para no pasar del límite por minuto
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

/* ---------- Lectura con IA (Gemini, nivel gratuito) ---------- */
const espera = ms => new Promise(r => setTimeout(r, ms));
const ia = { modelos: null, llamadas: 0, agotada: false, nota: '' };
let cache = {};

function htmlATexto(html) {
  return limpiar(String(html || '')
    .replace(/<(script|style|noscript|svg|nav|header|footer|form)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<(br|\/p|\/div|\/li|\/h\d|\/tr)[^>]*>/gi, '. '));
}

async function modelosGemini() {
  if (ia.modelos) return ia.modelos;
  ia.modelos = [];
  if (process.env.GEMINI_MODEL) return (ia.modelos = [process.env.GEMINI_MODEL]);
  try {
    const r = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=200', { headers: { 'x-goog-api-key': GEMINI_KEY } });
    const j = await r.json();
    const nombres = (j.models || [])
      .filter(m => (m.supportedGenerationMethods || []).includes('generateContent'))
      .map(m => m.name.replace(/^models\//, ''))
      .filter(n => /gemini/i.test(n) && !/embed|image|imagen|tts|audio|live|veo|robotics|computer|learnlm/i.test(n));
    // Preferencia: modelos rápidos y ligeros (más cupo gratuito), estables antes que de prueba.
    const puntos = n => (/lite/i.test(n) ? 0 : /flash|hydrogen/i.test(n) ? 1 : 3) + (/preview|exp/i.test(n) ? 2 : 0) + (/latest/i.test(n) ? 0.5 : 0);
    ia.modelos = nombres.sort((a, b) => puntos(a) - puntos(b)).slice(0, 5);
  } catch (e) {
    ia.nota = 'No se pudo consultar la lista de modelos de la IA: ' + e.message;
  }
  if (!ia.modelos.length && !ia.nota) ia.nota = 'La clave de la IA no da acceso a ningún modelo';
  return ia.modelos;
}

const INSTRUCCIONES = `Eres un asistente que extrae eventos de textos de webs de Navarra (España) para una agenda.
Devuelve SOLO un objeto JSON con esta forma: {"eventos":[{"titulo":"","fecha_inicio":"AAAA-MM-DD","hora_inicio":"HH:MM o null","fecha_fin":"AAAA-MM-DD o null","hora_fin":"HH:MM o null","lugar":"","pueblo":"","precio":"","descripcion":"","confianza":"alta o baja"}]}
Reglas:
- Incluye solo actividades abiertas al público con una fecha concreta: conciertos, teatro, fiestas, visitas, catas, ferias, exposiciones, rutas, talleres, deporte, etc.
- No incluyas convocatorias de subvenciones, plazos administrativos, ofertas de empleo ni noticias sobre algo que ya ha pasado.
- Si el texto dice "este sábado", "el próximo día 12" o similar, calcula la fecha usando la fecha de publicación del texto.
- No inventes nada. Si falta la fecha o no estás seguro de ella, pon "confianza":"baja".
- "pueblo" es el municipio donde se celebra (por ejemplo "Olite", "Tafalla", "Ujué"). "lugar" es el sitio concreto (plaza, iglesia, casa de cultura...).
- Si un evento tiene varias sesiones en días distintos, crea un evento por cada día.
- "descripcion": una frase breve, con tus propias palabras, de máximo 200 caracteres.
- "titulo": breve y claro, en español, sin mayúsculas innecesarias.
- Si no hay eventos, devuelve {"eventos":[]}.`;

async function iaExtraer(texto, contexto) {
  if (!GEMINI_KEY || ia.agotada) return null;
  if (ia.llamadas >= MAX_LLAMADAS_IA) { ia.agotada = true; ia.nota = `Tope de ${MAX_LLAMADAS_IA} consultas a la IA en esta ejecución; el resto se leerá mañana`; return null; }
  const modelos = await modelosGemini();
  const prompt = `${INSTRUCCIONES}\n\nFecha de hoy: ${horaNavarra().slice(0, 10)}\n${contexto}\n\nTEXTO:\n${texto}`;
  for (const modelo of modelos) {
    if (ia.llamadas) await espera(PAUSA_IA);
    ia.llamadas++;
    try {
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${modelo}:generateContent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': GEMINI_KEY },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: { temperature: 0, responseMimeType: 'application/json' },
        }),
        signal: AbortSignal.timeout(90000),
      });
      const j = await r.json();
      if (!r.ok) {
        // Cupo agotado o modelo no disponible: se prueba el siguiente modelo.
        ia.nota = `La IA (${modelo}) respondió ${r.status}: ${(j.error && j.error.message || '').slice(0, 120)}`;
        continue;
      }
      const salida = (j.candidates?.[0]?.content?.parts || []).map(p => p.text || '').join('').replace(/```json|```/g, '').trim();
      const datos = JSON.parse(salida || '{"eventos":[]}');
      ia.nota = '';
      return Array.isArray(datos) ? datos : (datos.eventos || []);
    } catch (e) {
      ia.nota = `Error con la IA (${modelo}): ${e.message}`;
    }
  }
  ia.agotada = true;
  return null;
}

/** Pasa los eventos de la IA al formato común del robot. */
function deIa(lista, origen) {
  const out = [];
  for (const e of lista || []) {
    if (!e || !e.titulo || !/^\d{4}-\d{2}-\d{2}$/.test(e.fecha_inicio || '')) continue;
    const hi = /^\d{1,2}:\d{2}$/.test(e.hora_inicio || '') ? e.hora_inicio.padStart(5, '0') : null;
    const ff = /^\d{4}-\d{2}-\d{2}$/.test(e.fecha_fin || '') ? e.fecha_fin : e.fecha_inicio;
    const hf = /^\d{1,2}:\d{2}$/.test(e.hora_fin || '') ? e.hora_fin.padStart(5, '0') : null;
    out.push({
      id: huella(origen.id + '|' + e.titulo + '|' + e.fecha_inicio),
      titulo: limpiar(e.titulo),
      inicio: `${e.fecha_inicio} ${hi || '00:00'}:00`,
      fin: hf ? `${ff} ${hf}:00` : hi && ff === e.fecha_inicio ? `${ff} ${hi}:00` : `${ff} 23:59:59`,
      todoElDia: !hi,
      lugar: limpiar(e.lugar), textosPueblo: [e.pueblo, e.lugar],
      descripcion: limpiar(e.descripcion), enlace: origen.enlace, precio: limpiar(e.precio),
      dudoso: e.confianza === 'baja',
    });
  }
  return out;
}

/** Lee con la IA un texto, o reutiliza lo leído si no ha cambiado. */
async function leerConIa(claveCache, texto, contexto, origen) {
  const firma = huella(texto);
  const previo = cache[claveCache];
  if (previo && previo.firma === firma) { previo.usado = horaNavarra().slice(0, 10); return deIa(previo.eventos, origen); }
  const eventos = await iaExtraer(texto, contexto);
  if (eventos === null) return previo ? deIa(previo.eventos, origen) : [];
  cache[claveCache] = { firma, eventos, usado: horaNavarra().slice(0, 10) };
  return deIa(eventos, origen);
}

/* ---------- Noticias de WordPress ---------- */
async function leerNoticias(f) {
  const base = f.url.replace(/\/+$/, '');
  const desde = new Date(Date.now() - DIAS_NOTICIAS * 864e5).toISOString().slice(0, 19);
  const r = await get(`${base}/wp-json/wp/v2/posts?per_page=30&modified_after=${desde}&orderby=modified&order=desc&_fields=id,date,modified,link,title,content`);
  if (!r.ok) return [];
  let posts;
  try { posts = JSON.parse(r.text); } catch { return []; }
  const out = [];
  for (const p of Array.isArray(posts) ? posts : []) {
    const titulo = limpiar(p.title?.rendered);
    const texto = recortar(titulo + '. ' + htmlATexto(p.content?.rendered), 6000);
    const contexto = `Fuente: ${f.nombre}. Fecha de publicación del texto: ${String(p.date).slice(0, 10)}.`;
    out.push(...await leerConIa(`${f.nombre}|post|${p.id}`, texto, contexto, { id: `${f.nombre}|${p.id}`, enlace: p.link || base }));
  }
  return out;
}

/* ---------- Página de agenda o actividades ---------- */
async function leerPagina(f) {
  const r = await get(f.url);
  if (!r.ok) return [];
  const texto = recortar(htmlATexto(r.text), 12000);
  if (texto.length < 200) return [];
  const contexto = `Fuente: ${f.nombre} (${f.url}). Es el texto de una página web; la fecha de publicación es desconocida, así que usa la fecha de hoy como referencia y no incluyas eventos anteriores a hoy.`;
  return leerConIa(`${f.nombre}|pagina|${f.url}`, texto, contexto, { id: `${f.nombre}|pagina`, enlace: f.url });
}

/* ---------- Texto pegado a mano en un archivo del repositorio ---------- */
async function leerTexto(f) {
  let bruto = '';
  try { bruto = await readFile(new URL('../' + f.archivo, import.meta.url), 'utf8'); } catch { return []; }
  // Se ignoran las líneas de instrucciones, que empiezan por #.
  const texto = bruto.split('\n').filter(l => !l.trim().startsWith('#')).join('\n').trim();
  if (texto.length < 20) return [];
  // Si es muy largo, se lee por trozos, cortando por líneas en blanco.
  const trozos = [];
  let actual = '';
  for (const parte of texto.split(/\n\s*\n/)) {
    if ((actual + '\n\n' + parte).length > 8000 && actual) { trozos.push(actual); actual = parte; }
    else actual = actual ? actual + '\n\n' + parte : parte;
  }
  if (actual) trozos.push(actual);
  const contexto = `Fuente: ${f.nombre}. Es texto copiado a mano de ${f.url}; la fecha de publicación es desconocida, así que usa la fecha de hoy como referencia y no incluyas eventos anteriores a hoy.` + (f.pueblo ? ` Si no se indica otro pueblo, los eventos son de ${PUEBLOS[f.pueblo]?.nombre || f.pueblo}.` : '');
  const out = [];
  for (let i = 0; i < trozos.length; i++) {
    out.push(...await leerConIa(`${f.nombre}|texto|${i}`, recortar(trozos[i], 9000), contexto, { id: `${f.nombre}|texto|${i}`, enlace: f.url }));
  }
  return out;
}

/* ---------- Buzón: respuestas de un formulario de Google publicadas como CSV ---------- */
const DIAS_BUZON = 60; // solo se leen los mensajes enviados en los últimos días

function leerCsv(texto) {
  const filas = [];
  let fila = [], campo = '', comillas = false;
  for (let i = 0; i < texto.length; i++) {
    const c = texto[i];
    if (comillas) {
      if (c === '"' && texto[i + 1] === '"') { campo += '"'; i++; }
      else if (c === '"') comillas = false;
      else campo += c;
    } else if (c === '"') comillas = true;
    else if (c === ',') { fila.push(campo); campo = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && texto[i + 1] === '\n') i++;
      fila.push(campo); filas.push(fila); fila = []; campo = '';
    } else campo += c;
  }
  if (campo || fila.length) { fila.push(campo); filas.push(fila); }
  return filas.filter(f => f.some(x => x.trim()));
}

/** «9/12/2026 10:15:32» o «2026-12-09 10:15:32» → «2026-12-09». */
function fechaMarca(m) {
  const a = String(m || '').match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (a) return `${a[3]}-${a[2].padStart(2, '0')}-${a[1].padStart(2, '0')}`;
  const b = String(m || '').match(/(\d{4})-(\d{2})-(\d{2})/);
  return b ? b[0] : '';
}

async function leerBuzon(f) {
  const r = await get(f.url);
  if (!r.ok) throw new Error('no se pudo leer la hoja del buzón (¿está publicada como CSV?)');
  const filas = leerCsv(r.text).slice(1); // la primera fila son los títulos de las columnas
  const desde = sumarDias(horaNavarra().slice(0, 10), -DIAS_BUZON);
  const out = [];
  for (const fila of filas) {
    const enviado = fechaMarca(fila[0]);
    const mensaje = fila.slice(1).join('\n').trim();
    if (!mensaje || (enviado && enviado < desde)) continue;
    const contexto = `Fuente: ${f.nombre}. Mensaje con avisos de eventos enviado el ${enviado || 'día de hoy'} (usa esa fecha para entender «hoy», «mañana», «este sábado»…). No incluyas eventos anteriores a hoy.` + (f.pueblo ? ` Si no se indica otro pueblo, los eventos son de ${PUEBLOS[f.pueblo]?.nombre || f.pueblo}.` : '');
    const id = huella(fila[0] + '|' + mensaje);
    out.push(...await leerConIa(`${f.nombre}|buzon|${id}`, recortar(mensaje, 8000), contexto, { id: `${f.nombre}|${id}`, enlace: f.enlace || '' }));
  }
  return out;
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
  if (GEMINI_KEY) {
    r = await get(`${base}/wp-json/wp/v2/posts?per_page=1&_fields=id`);
    if (r.ok && r.text.trim().startsWith('[')) return { tipo: 'noticias', url: base, nota: 'Noticias de WordPress, leídas con la IA' };
    const agenda = conEnlaces.find(c => /agenda|eventos|actividades/.test(c.url));
    return { tipo: 'pagina', url: agenda ? agenda.url : base, nota: 'Página leída con la IA' };
  }
  return { tipo: 'sin datos', url: base, nota: 'Sin eventos en formato ordenado' };
}

/* ---------- Validar y dejar cada evento listo para la app ---------- */
function preparar(n, f, ahora, limite) {
  const titulo = limpiar(n.titulo);
  if (!titulo) return { motivo: 'sin título' };
  if (n.cancelado) return { motivo: 'cancelado' };
  if (n.dudoso) return { motivo: 'dato dudoso' };
  const pueblo = buscarPueblo([...(n.textosPueblo || []), n.lugar, titulo, n.descripcion]) || f.pueblo || '';
  if (!PUEBLOS[pueblo]) return { motivo: 'fuera de la merindad o sin pueblo claro' };
  if (!/^\d{4}-\d{2}-\d{2}/.test(n.inicio || '')) return { motivo: 'fecha no válida' };
  const fin = n.fin || n.inicio;
  // Un evento sin hora de final sigue en la agenda hasta que acaba su día.
  if ((fin === n.inicio ? fin.slice(0, 10) + ' 23:59:59' : fin) < ahora) return { motivo: 'ya ha pasado' };
  if (n.inicio.slice(0, 10) > limite) return { motivo: 'demasiado lejano' };
  return {
    ev: {
      id: huella(f.nombre + '|' + n.id), fuente: f.nombre, fuenteUrl: f.url,
      titulo, inicio: n.inicio, fin, todoElDia: !!n.todoElDia,
      lugar: /^(no indicad|sin indicar|sin especificar|no especificad|desconocid|n\/a$|null$|-$)/i.test(limpiar(n.lugar)) ? '' : limpiar(n.lugar), pueblo, puebloNombre: PUEBLOS[pueblo].nombre,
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
try { cache = JSON.parse(await readFile(RUTA_CACHE, 'utf8')); } catch { cache = {}; }
const TIPOS = ['tec', 'ical', 'jsonld', 'noticias', 'pagina', 'texto', 'buzon'];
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
  Object.assign(f, { tipo: res.tipo, url: res.tipo === 'explorar' ? f.url : res.url, nota: `${res.nota} (${hoy})`, activa: TIPOS.includes(res.tipo) });
  cambios = true;
  console.log(`Explorada ${f.nombre}: ${res.nota}`);
}
if (cambios) await writeFile(RUTA_FUENTES, JSON.stringify(fuentes, null, 2) + '\n');

// 2. Leer las fuentes activas, por orden: si un evento se repite, se queda el de la fuente que va antes.
const eventos = [];
const ya = new Set();
for (const f of fuentes.filter(f => f.activa && TIPOS.includes(f.tipo))) {
  let lista = [], nota = '';
  try {
    if (['noticias', 'pagina', 'texto', 'buzon'].includes(f.tipo) && !GEMINI_KEY) throw new Error('falta la clave GEMINI_API_KEY');
    lista = f.tipo === 'tec' ? await leerTec(f, hoy, limite)
      : f.tipo === 'ical' ? await leerIcal(f)
      : f.tipo === 'jsonld' ? await leerJsonLd(f)
      : f.tipo === 'noticias' ? await leerNoticias(f)
      : f.tipo === 'texto' ? await leerTexto(f)
      : f.tipo === 'buzon' ? await leerBuzon(f)
      : await leerPagina(f);
  } catch (e) {
    nota = 'Error: ' + e.message;
  }
  let ok = 0;
  const motivos = {};
  for (const n of lista) {
    const r = preparar(n, f, ahora, limite);
    if (!r.ev) { motivos[r.motivo] = (motivos[r.motivo] || 0) + 1; continue; }
    const k = claveDuplicado(r.ev);
    const previo = ya.has(k) ? true : eventos.find(e => mismoEvento(e, r.ev));
    if (previo) {
      // Si la versión que ya teníamos no dice dónde es y esta sí, se completa.
      if (previo !== true && (!previo.lugar || previo.lugar === previo.puebloNombre) && r.ev.lugar && r.ev.lugar !== r.ev.puebloNombre) previo.lugar = r.ev.lugar;
      motivos.repetido = (motivos.repetido || 0) + 1; continue;
    }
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
informe.push(GEMINI_KEY ? `Consultas a la IA en esta ejecución: ${ia.llamadas}${ia.modelos && ia.modelos.length ? ' (modelo: ' + ia.modelos[0] + ')' : ''}.${ia.nota ? ' Aviso: ' + ia.nota + '.' : ''}\n` : 'La IA no está activada (falta el secreto GEMINI_API_KEY).\n');
// La caché guarda solo lo usado en los últimos 90 días.
const corte = sumarDias(hoy, -90);
for (const k of Object.keys(cache)) if ((cache[k].usado || '') < corte) delete cache[k];
await writeFile(RUTA_CACHE, JSON.stringify(cache) + '\n');
const noActivas = fuentes.filter(f => !f.activa);
if (noActivas.length) informe.push('Fuentes no activas: ' + noActivas.map(f => `${f.nombre} (${f.nota || f.tipo})`).join('; ') + '\n');
await writeFile(RUTA_INFORME, informe.join('\n'));
console.log(`Agenda actualizada: ${eventos.length} eventos.`);
