// Datos comunes: pueblos de la Merindad de Olite, categorías y utilidades de texto y fechas.

export const PUEBLOS = {
  olite: { nombre: 'Olite-Erriberri', lat: 42.482, lng: -1.650 },
  artajona: { nombre: 'Artajona', lat: 42.588, lng: -1.765 },
  barasoain: { nombre: 'Barásoain', lat: 42.604, lng: -1.648 },
  beire: { nombre: 'Beire', lat: 42.454, lng: -1.621 },
  berbinzana: { nombre: 'Berbinzana', lat: 42.527, lng: -1.834 },
  caparroso: { nombre: 'Caparroso', lat: 42.341, lng: -1.648 },
  falces: { nombre: 'Falces', lat: 42.389, lng: -1.795 },
  funes: { nombre: 'Funes', lat: 42.316, lng: -1.801 },
  garinoain: { nombre: 'Garínoain', lat: 42.595, lng: -1.652 },
  larraga: { nombre: 'Larraga', lat: 42.559, lng: -1.848 },
  leoz: { nombre: 'Leoz', lat: 42.622, lng: -1.556 },
  marcilla: { nombre: 'Marcilla', lat: 42.329, lng: -1.738 },
  mendigorria: { nombre: 'Mendigorría', lat: 42.627, lng: -1.835 },
  milagro: { nombre: 'Milagro', lat: 42.241, lng: -1.767 },
  miranda: { nombre: 'Miranda de Arga', lat: 42.483, lng: -1.828 },
  murillocuende: { nombre: 'Murillo el Cuende', lat: 42.395, lng: -1.593 },
  murillofruto: { nombre: 'Murillo el Fruto', lat: 42.394, lng: -1.466 },
  oloriz: { nombre: 'Olóriz', lat: 42.637, lng: -1.613 },
  orisoain: { nombre: 'Orísoain', lat: 42.611, lng: -1.609 },
  peralta: { nombre: 'Peralta', lat: 42.336, lng: -1.800 },
  pitillas: { nombre: 'Pitillas', lat: 42.419, lng: -1.583 },
  pueyo: { nombre: 'Pueyo', lat: 42.567, lng: -1.646 },
  sanmartin: { nombre: 'San Martín de Unx', lat: 42.525, lng: -1.562 },
  santacara: { nombre: 'Santacara', lat: 42.375, lng: -1.545 },
  tafalla: { nombre: 'Tafalla', lat: 42.528, lng: -1.674 },
  ujue: { nombre: 'Ujué', lat: 42.500, lng: -1.500 },
  unzue: { nombre: 'Unzué', lat: 42.651, lng: -1.627 },
};

export const CATEGORIAS = [
  { slug: 'fiestas', claves: ['fiesta', 'fiestas', 'romeria', 'medieval', 'olentzero', 'reyes magos', 'cabalgata', 'carnaval', 'patronales', 'vendimia'] },
  { slug: 'teatro', claves: ['teatro', 'comedia', 'clown', 'circo', 'danza', 'espectaculo', 'titeres'] },
  { slug: 'musica', claves: ['concierto', 'musica', 'banda', 'coral', 'coro', 'jota', 'recital', 'orquesta'] },
  { slug: 'vino', claves: ['vino', 'vinos', 'cata', 'bodega', 'enoturismo', 'gastronomia', 'gastronomica', 'degustacion', 'pintxo'] },
  { slug: 'visitas', claves: ['visita guiada', 'visita', 'patrimonio', 'palacio', 'museo', 'yacimiento', 'iglesia'] },
  { slug: 'naturaleza', claves: ['senderismo', 'ruta', 'paseo', 'laguna', 'aves', 'naturaleza', 'btt', 'bici', 'marcha'] },
  { slug: 'cultura', claves: ['exposicion', 'charla', 'conferencia', 'presentacion', 'libro', 'cine', 'proyeccion', 'euskera'] },
  { slug: 'infantil', claves: ['infantil', 'ninos', 'ninas', 'familia', 'familias', 'txiki', 'cuentacuentos'] },
  { slug: 'deporte', claves: ['carrera', 'torneo', 'deporte', 'partido', 'pelota', 'campeonato'] },
  { slug: 'vida', claves: ['mercado', 'mercadillo', 'feria', 'pleno', 'curso', 'taller', 'jornada', 'comercio'] },
];

export function normalizar(s) {
  return String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

// Cómo puede aparecer cada pueblo en un texto (sin tildes, en minúsculas), los nombres largos primero.
const ALIAS = [['erriberri', 'olite'], ['azkoien', 'peralta'], ['uxue', 'ujue'], ['olite', 'olite']];
const CLAVES_PUEBLO = Object.entries(PUEBLOS).map(([k, p]) => [normalizar(p.nombre), k])
  .concat(ALIAS)
  .sort((a, b) => b[0].length - a[0].length);

export function contiene(texto, clave) {
  return new RegExp('(^|[^a-z])' + clave.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '($|[^a-z])').test(texto);
}

/** Busca un pueblo de la merindad en varios textos, por orden de preferencia. Devuelve su clave o ''. */
export function buscarPueblo(textos) {
  for (const s of textos) {
    if (!s) continue;
    const t = normalizar(limpiar(s));
    for (const [nombre, clave] of CLAVES_PUEBLO) if (contiene(t, nombre)) return clave;
  }
  return '';
}

export function categoriasDe(texto) {
  const t = normalizar(texto);
  const c = CATEGORIAS.filter(c => c.claves.some(k => contiene(t, k))).map(c => c.slug).slice(0, 3);
  return c.length ? c : ['vida'];
}

const ENTIDADES = {
  nbsp: ' ', amp: '&', quot: '"', apos: '’', lt: '<', gt: '>', aacute: 'á', eacute: 'é', iacute: 'í',
  oacute: 'ó', uacute: 'ú', ntilde: 'ñ', Aacute: 'Á', Eacute: 'É', Iacute: 'Í', Oacute: 'Ó', Uacute: 'Ú',
  Ntilde: 'Ñ', uuml: 'ü', laquo: '«', raquo: '»', hellip: '…', ndash: '–', mdash: '—', rsquo: '’',
  lsquo: '‘', ldquo: '“', rdquo: '”', euro: '€', iexcl: '¡', iquest: '¿',
};
export function limpiar(s) {
  return String(s || '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&#(\d+);/g, (m, n) => String.fromCodePoint(+n))
    .replace(/&#x([0-9a-f]+);/gi, (m, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&([a-z]+);/gi, (m, n) => ENTIDADES[n] ?? ' ')
    .replace(/\s+/g, ' ').trim();
}

export function recortar(s, max) {
  if (s.length <= max) return s;
  const corte = s.slice(0, max);
  return corte.slice(0, corte.lastIndexOf(' ')) + '…';
}

/** Fecha y hora en Navarra como texto 'AAAA-MM-DD HH:MM:SS'. */
export function horaNavarra(fecha = new Date()) {
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Europe/Madrid', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
  }).format(fecha).replace('T', ' ');
}

export function sumarDias(textoFecha, dias) {
  const d = new Date(textoFecha.slice(0, 10) + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}

export function claveDuplicado(ev) {
  return ev.inicio.slice(0, 10) + '|' + ev.pueblo + '|' + normalizar(ev.titulo).replace(/[^a-z0-9]/g, '').slice(0, 25);
}

/* ---------- Repetidos: el mismo acto contado con títulos distintos ---------- */
const VACIAS = new Set(['de', 'del', 'la', 'las', 'el', 'los', 'en', 'y', 'e', 'con', 'por', 'para', 'a', 'al', 'un', 'una', 'su', 'sus', 'o', 'u', 'que', 'taller', 'navidad', 'navideno', 'navidena', 'olite', 'erriberri']);
function palabras(t) {
  return new Set(normalizar(t).replace(/[^a-z0-9 ]/g, ' ').split(/\s+/)
    .filter(w => w.length > 2 && !VACIAS.has(w)).map(w => w.replace(/(es|s)$/, '')));
}
function parecido(a, b) {
  const A = palabras(a), B = palabras(b);
  if (!A.size || !B.size) return normalizar(a) === normalizar(b) ? 1 : 0;
  let comunes = 0;
  for (const w of A) if (B.has(w)) comunes++;
  return comunes / Math.min(A.size, B.size);
}
const minutos = ev => ev.todoElDia ? -1 : (+ev.inicio.slice(11, 13)) * 60 + (+ev.inicio.slice(14, 16));

/** ¿Es el mismo acto? Mismo día y pueblo, y título parecido a la misma hora (o casi igual con menos de una hora de diferencia). */
export function mismoEvento(a, b) {
  if (a.inicio.slice(0, 10) !== b.inicio.slice(0, 10) || a.pueblo !== b.pueblo) return false;
  const ma = minutos(a), mb = minutos(b), p = parecido(a.titulo, b.titulo);
  if (ma === mb) return p >= 0.5;
  if (ma >= 0 && mb >= 0 && Math.abs(ma - mb) <= 60) return p >= 0.8;
  return false;
}
