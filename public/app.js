const $ = (id) => document.getElementById(id);

// ---- tiny helpers ---------------------------------------------------------
const store = {
  get(k, d) { try { const v = localStorage.getItem(`bc.${k}`); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(`bc.${k}`, JSON.stringify(v)); } catch { /* private mode: fine */ } },
};

// build DOM without innerHTML (all text from APIs goes through textContent)
function h(tag, props = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k === 'class') n.className = v;
    else if (k === 'style') n.style.cssText = v;
    else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else n.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) n.append(kid.nodeType ? kid : String(kid));
  return n;
}
function svg(markup, cls = '') {
  const t = document.createElement('template');
  t.innerHTML = `<svg viewBox="0 0 24 24" class="${cls}">${markup}</svg>`; // static markup only
  return t.content.firstChild;
}
const ARROW = '<path d="M12 3l5.5 15L12 14.5 6.5 18z" class="fill"/>';
const PIN = '<path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11z"/><circle cx="12" cy="10" r="2.3"/>';
const EXTERNAL = '<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>';

function metresBetween(a, b) {
  const R = 6371000, rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad, dLon = (b.lon - a.lon) * rad;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}
function bearing(a, b) {
  const rad = Math.PI / 180;
  const y = Math.sin((b.lon - a.lon) * rad) * Math.cos(b.lat * rad);
  const x = Math.cos(a.lat * rad) * Math.sin(b.lat * rad) - Math.sin(a.lat * rad) * Math.cos(b.lat * rad) * Math.cos((b.lon - a.lon) * rad);
  return (Math.atan2(y, x) / rad + 360) % 360;
}
const COMPASS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
const compass = (deg) => COMPASS[Math.round(deg / 45) % 8];

// ---- settings -------------------------------------------------------------
const SKINS = [
  { id: 'night', name: 'Night', note: 'Modern, dark glass' },
  { id: 'retro', name: 'Retro', note: '90s amber display' },
  { id: 'sport', name: 'Sport', note: 'Carbon and red' },
  { id: 'day', name: 'Day', note: 'Light, for bright rooms' },
];
const settings = {
  skin: store.get('skin', 'night'),
  units: store.get('units', 'kmh'),
  lang: store.get('lang', 'auto'),
};
const wikiLang = () => (settings.lang === 'auto' ? (navigator.language || 'en').slice(0, 2).toLowerCase() : settings.lang);

function applySkin(id) {
  if (!SKINS.some((s) => s.id === id)) id = 'night';
  settings.skin = id;
  store.set('skin', id);
  document.documentElement.dataset.skin = id;
  const bg = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim();
  document.querySelector('meta[name="theme-color"]').setAttribute('content', bg || '#000');
  document.querySelectorAll('.skin-card').forEach((c) => c.classList.toggle('active', c.dataset.skin === id));
}

function buildSkinPicker() {
  const box = $('skinPicker');
  for (const s of SKINS) {
    box.append(h('button', { class: 'skin-card', 'data-skin': s.id, onclick: () => applySkin(s.id) },
      h('div', { class: 'mini' }, h('b', {}, '88'), h('span', {}, 'km/h')),
      h('div', { class: 'label' }, s.name, h('small', {}, s.note))));
  }
}

// ---- pages ----------------------------------------------------------------
function showPage(name) {
  if (!document.querySelector(`.page[data-page="${CSS.escape(name)}"]`)) name = 'home';
  document.querySelectorAll('.page').forEach((p) => { p.hidden = p.dataset.page !== name; });
  document.querySelectorAll('.dock button').forEach((b) => b.classList.toggle('active', b.dataset.page === name));
  store.set('page', name);
}
document.querySelectorAll('.dock button').forEach((b) => b.addEventListener('click', () => showPage(b.dataset.page)));

// ---- clock ----------------------------------------------------------------
// The game's clock (BeamNG.Earth keeps it on the local time where you're driving) while the live add-on reports it;
// the device's own clock otherwise.
const WORLD_STALE_MS = 10_000;
let world = null; // { clockH, clockRate, utcOffset, weather, receivedAt }

function worldFresh() { return world && performance.now() - world.receivedAt < WORLD_STALE_MS; }

function tick() {
  const fmt = { hour: '2-digit', minute: '2-digit' };
  let text, title;
  if (worldFresh() && Number.isFinite(world.clockH)) {
    const elapsedH = (performance.now() - world.receivedAt) / 3_600_000;
    const h = (((world.clockH + elapsedH * (world.clockRate || 0)) % 24) + 24) % 24;
    const d = new Date(2000, 0, 1, Math.floor(h), Math.floor((h % 1) * 60));
    text = d.toLocaleTimeString([], fmt);
    const off = world.utcOffset;
    title = Number.isFinite(off) ? `Local time in game (UTC${off >= 0 ? '+' : '−'}${fmtOffset(Math.abs(off))})` : 'Local time in game';
  } else {
    text = new Date().toLocaleTimeString([], fmt);
    title = 'Device time (no game clock yet)';
  }
  $('clock').textContent = text;
  $('clock').title = title;
  $('clock').classList.toggle('is-game', !!(worldFresh() && Number.isFinite(world.clockH)));
  renderWeather();
}
function fmtOffset(h) {
  const m = Math.round((h % 1) * 60);
  return m ? `${Math.floor(h)}:${String(m).padStart(2, '0')}` : String(Math.floor(h));
}

// WMO weather codes (what BeamNG.Earth's weather reports) to a short label
function wmoLabel(code) {
  if (!Number.isFinite(code)) return '';
  if (code === 0) return 'Clear';
  if (code <= 2) return 'Partly cloudy';
  if (code === 3) return 'Overcast';
  if (code <= 48) return 'Fog';
  if (code <= 57) return 'Drizzle';
  if (code <= 67) return 'Rain';
  if (code <= 77) return 'Snow';
  if (code <= 82) return 'Showers';
  if (code <= 86) return 'Snow showers';
  return 'Thunderstorm';
}
function renderWeather() {
  const el = $('weather');
  const w = worldFresh() ? world.weather : null;
  if (!w || (!Number.isFinite(w.tempC) && !Number.isFinite(w.code))) { el.hidden = true; return; }
  const f = settings.units === 'mph';
  const temp = Number.isFinite(w.tempC) ? `${Math.round(f ? w.tempC * 9 / 5 + 32 : w.tempC)}°${f ? 'F' : 'C'}` : '';
  el.textContent = [temp, wmoLabel(w.code)].filter(Boolean).join(' · ');
  el.title = 'Weather in game (BeamNG.Earth)';
  el.hidden = false;
}

function onWorld(data) {
  world = { ...data, receivedAt: performance.now() };
  tick();
}

tick();
setInterval(tick, 1000);

// ---- full screen + keep the screen awake ----------------------------------
const docEl = document.documentElement;
const fsApi = {
  supported: !!(docEl.requestFullscreen || docEl.webkitRequestFullscreen),
  active: () => !!(document.fullscreenElement || document.webkitFullscreenElement),
  enter: () => (docEl.requestFullscreen ? docEl.requestFullscreen({ navigationUI: 'hide' }) : docEl.webkitRequestFullscreen()),
  exit: () => (document.exitFullscreen ? document.exitFullscreen() : document.webkitExitFullscreen()),
};
const standalone = matchMedia('(display-mode: fullscreen), (display-mode: standalone)').matches || navigator.standalone;

function toggleFullscreen() {
  try {
    const p = fsApi.active() ? fsApi.exit() : fsApi.enter();
    if (p && p.catch) p.catch(() => {});
  } catch { /* refused: nothing to do */ }
}
function syncFullscreen() {
  const on = fsApi.active();
  document.body.classList.toggle('is-fullscreen', on);
  $('fsBtn2').textContent = on ? 'Exit full screen' : 'Go full screen';
}
if (fsApi.supported && !standalone) {
  $('fsBtn').hidden = false;
  $('fsBtn').addEventListener('click', toggleFullscreen);
  $('fsBtn2').addEventListener('click', toggleFullscreen);
  document.addEventListener('fullscreenchange', syncFullscreen);
  document.addEventListener('webkitfullscreenchange', syncFullscreen);
} else {
  $('fsBtn2').hidden = true;
  $('fsNote').textContent = standalone
    ? 'Already running as a full-screen app.'
    : "This browser can't go full screen. On iPhone, use Share → Add to Home Screen instead.";
}

let wakeLock = null;
async function keepAwake() {
  if (!('wakeLock' in navigator) || document.visibilityState !== 'visible' || wakeLock) return;
  try {
    wakeLock = await navigator.wakeLock.request('screen');
    wakeLock.addEventListener('release', () => { wakeLock = null; });
  } catch { /* needs https; harmless without */ }
}
document.addEventListener('visibilitychange', keepAwake);
document.addEventListener('click', keepAwake, { once: true });
keepAwake();

// ---- websocket: live telemetry + location ----------------------------------
function connectWs() {
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  const ws = new WebSocket(`${proto}://${location.host}`);
  ws.onopen = () => $('conn').classList.add('live');
  ws.onclose = () => { $('conn').classList.remove('live'); setTimeout(connectWs, 1500); };
  ws.onerror = () => ws.close();
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.type === 'telemetry') renderTelemetry(msg.data);
    if (msg.type === 'location') onLocation(msg.data);
    if (msg.type === 'world') onWorld(msg.data);
  };
}

// ---- Drive: gauges ----------------------------------------------------------
const ARC = 405.27; // three quarters of the gauge circle, see style.css
let rpmMax = 7000;
function renderTelemetry(t) {
  const speed = settings.units === 'mph' ? t.speedKph / 1.609344 : t.speedKph;
  $('speed').textContent = Math.round(Math.abs(speed));
  $('gear').textContent = t.gear === 0 ? 'R' : t.gear === 1 ? 'N' : t.gear - 1;
  if (t.rpm > rpmMax * 0.98) rpmMax = Math.ceil((t.rpm * 1.05) / 500) * 500; // learn this car's rev range
  const frac = Math.max(0, Math.min(1, t.rpm / rpmMax));
  const arc = $('rpmArc');
  arc.style.strokeDasharray = `${(frac * ARC).toFixed(1)} 540.35`;
  arc.classList.toggle('redline', frac > 0.9);
  const fuel = Math.max(0, Math.min(100, t.fuelPct));
  $('fuelBar').style.width = `${fuel}%`;
  $('fuelBar').classList.toggle('low', fuel < 15);
}
function renderUnits() {
  $('speedUnit').textContent = settings.units === 'mph' ? 'mph' : 'km/h';
  document.querySelectorAll('#unitsSeg button').forEach((b) => b.classList.toggle('active', b.dataset.units === settings.units));
}
document.querySelectorAll('#unitsSeg button').forEach((b) => b.addEventListener('click', () => {
  settings.units = b.dataset.units; store.set('units', settings.units); renderUnits();
}));

// ---- location -------------------------------------------------------------
const PLACE_REFRESH_M = 500;    // re-ask "where am I" after moving this far
const AROUND_REFRESH_M = 2000;  // re-list nearby articles after moving this far (they cover 10 km)
const RETRY_MS = 15_000;
const LIVE_STALE_MS = 10_000;

let loc = null;             // latest position, plus receivedAt
let place = null;           // /api/place answer
let around = [];            // /api/wiki/around answer
let placeAt = null, aroundAt = null, retryAt = 0;

async function onLocation(l) {
  if (!l || typeof l.lat !== 'number') return;
  loc = { ...l, receivedAt: Date.now() };
  renderLocStatus();
  renderHeading();
  renderAround();

  const manual = l.source === 'manual';
  const now = Date.now();
  const needPlace = manual || (placeAt ? metresBetween(placeAt, l) >= PLACE_REFRESH_M : now >= retryAt);
  // (wait for the first place answer: it says which local-language wiki to top up from)
  const needAround = (place || needPlace) && (manual || (aroundAt ? metresBetween(aroundAt, l) >= AROUND_REFRESH_M : now >= retryAt));
  if (needPlace) {
    placeAt = { lat: l.lat, lon: l.lon };
    if (!(await refreshPlace())) { placeAt = null; retryAt = Date.now() + RETRY_MS; }
  }
  if (needAround) {
    aroundAt = { lat: l.lat, lon: l.lon };
    if (!(await refreshAround())) { aroundAt = null; retryAt = Date.now() + RETRY_MS; }
  }
}

function renderHeading() {
  const hd = loc && Number.isFinite(loc.heading) ? loc.heading : null;
  $('heading').hidden = hd === null;
  if (hd === null) return;
  $('headingNeedle').style.transform = `rotate(${hd}deg)`;
  $('headingText').textContent = `${compass(hd)} ${Math.round(hd)}°`;
}

function renderLocStatus() {
  const box = $('locStatus');
  box.classList.remove('live', 'file', 'manual');
  if (!loc) return;
  const coords = `${loc.lat.toFixed(5)}, ${loc.lon.toFixed(5)}`;
  if (loc.source === 'live') {
    const stale = Date.now() - loc.receivedAt > LIVE_STALE_MS;
    if (!stale) box.classList.add('live');
    $('locSource').textContent = stale ? `Live feed paused · ${coords}` : `Live from BeamNG.Earth · ${coords}`;
  } else if (loc.source === 'earth-file') {
    box.classList.add('file');
    $('locSource').textContent = `BeamNG.Earth saved position · ${coords} · updates about once a minute`;
  } else {
    box.classList.add('manual');
    $('locSource').textContent = `Set manually · ${coords}`;
  }
}
setInterval(renderLocStatus, 2000);

// manual override (Settings)
const DEFAULT_HINT = $('locHint').textContent;
function showHint(text, isError) {
  $('locHint').textContent = text || DEFAULT_HINT;
  $('locHint').classList.toggle('error', !!isError);
}
$('locForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const parsed = parseCoords($('coordInput').value);
  if (parsed.error) return showHint(parsed.error, true);
  showHint();
  const res = await fetch('/api/location', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ lat: parsed.lat, lon: parsed.lon }),
  });
  if (!res.ok) return showHint((await res.json().catch(() => ({}))).error || 'Server rejected that location', true);
  $('coordInput').value = '';
});

// ---- place: town / district / region / country ------------------------------
const LEVEL_LABEL = { town: 'Town', district: 'District', region: 'Region', country: 'Country' };
let selected = { kind: 'level', level: 'town' }; // what Explore's detail panel shows

async function refreshPlace() {
  try {
    const res = await fetch(`/api/place?lat=${loc.lat}&lon=${loc.lon}&lang=${wikiLang()}`);
    if (!res.ok) throw new Error(res.status);
    const prevTown = place?.levels?.[0]?.name;
    const prevCountry = place?.countryCode;
    place = await res.json();
    renderPlace();
    if (place.levels?.[0]?.name !== prevTown && selected.kind === 'level') selected = { kind: 'level', level: 'town' };
    if (selected.kind === 'level') renderDetail();
    loadHereBlurb();
    if (place.countryCode && place.countryCode !== prevCountry) refreshRadio(place.countryCode);
    return true;
  } catch (err) {
    console.warn('place lookup failed', err);
    if (!place) $('sbPlace').textContent = 'Location lookup failed, retrying…';
    return false;
  }
}

function levelItem(level) { return place?.levels?.find((l) => l.level === level) || null; }

function renderPlace() {
  const levels = place?.levels || [];
  const town = levels[0];
  $('sbPlace').textContent = town ? town.name : (place?.road || 'Somewhere');
  $('hereTown').textContent = town ? town.name : 'Unnamed area';
  $('hereTrail').textContent = levels.slice(1).map((l) => l.name).join(' · ');

  const chips = $('levelChips');
  chips.replaceChildren();
  levels.forEach((l, i) => {
    if (i) chips.append(h('span', { class: 'chip-sep', 'aria-hidden': 'true' }, '›'));
    chips.append(h('button', {
      class: `chip${selected.kind === 'level' && selected.level === l.level ? ' active' : ''}`,
      onclick: () => { selected = { kind: 'level', level: l.level }; renderPlace(); renderAround(); renderDetail(); },
    }, h('span', { class: 'lvl' }, LEVEL_LABEL[l.level] || l.level), h('span', { class: 'nm' }, l.name)));
  });
}

// ---- Wikipedia summaries ---------------------------------------------------
const summaries = new Map(); // url -> Promise<summary>
function summaryFor(item) {
  const lang = wikiLang();
  const fallback = place?.localLang || '';
  let url;
  if (item.title) {
    url = `/api/wiki/summary?title=${encodeURIComponent(item.title)}&lang=${item.lang || lang}`;
  } else {
    const q = [item.name, place?.levels?.find((l) => l.level === 'country')?.name].filter(Boolean).join(' ');
    // (rounded so nearby lookups share a cache entry; the server only uses it to reject far-away namesakes)
    const near = placeAt ? `&near=${placeAt.lat.toFixed(2)},${placeAt.lon.toFixed(2)}&level=${item.level}` : '';
    url = `/api/wiki/summary?lang=${lang}&fallback=${fallback}&q=${encodeURIComponent(q)}${item.wikidata ? `&wikidata=${item.wikidata}` : ''}${near}`;
  }
  if (!summaries.has(url)) {
    const p = fetch(url).then((r) => (r.ok ? r.json() : Promise.reject(new Error(r.status))));
    p.catch(() => summaries.delete(url)); // don't cache failures
    summaries.set(url, p);
  }
  return summaries.get(url);
}

async function loadHereBlurb() {
  const town = place?.levels?.[0];
  $('hereBlurb').textContent = '';
  $('hereCredit').hidden = true;
  if (!town) return;
  try {
    const s = await summaryFor(town);
    if (place?.levels?.[0] !== town || s.none) return;
    $('hereBlurb').textContent = s.extract || s.description || '';
    $('hereCredit').hidden = !$('hereBlurb').textContent;
  } catch { /* the card still works without it */ }
}

let detailToken = 0;
async function renderDetail() {
  const box = $('detail');
  const item = selected.kind === 'level' ? levelItem(selected.level) : selected.item;
  if (!item) return;
  const token = ++detailToken;
  box.replaceChildren(h('div', { class: 'skeleton' }, h('i'), h('i'), h('i'), h('i'), h('i')));
  box.scrollTop = 0;
  let s;
  try { s = await summaryFor(item); } catch {
    if (token === detailToken) box.replaceChildren(h('p', { class: 'muted' }, "Couldn't reach Wikipedia. Tap again to retry."));
    return;
  }
  if (token !== detailToken) return; // a newer selection won
  if (s.none) {
    box.replaceChildren(h('h1', {}, item.name || item.title), h('p', { class: 'muted' }, 'No Wikipedia article for this one yet.'));
    return;
  }
  const hero = s.image ? h('img', { class: 'detail-img', src: s.image, alt: '' }) : null;
  box.replaceChildren(...[ // (replaceChildren would print a null as text: filtered below)
    hero,
    h('h1', {}, s.title),
    h('div', { class: 'desc' }, [s.description, s.lang !== wikiLang() ? `in ${s.lang.toUpperCase()} Wikipedia` : null].filter(Boolean).join(' · ')),
    h('p', { class: 'extract' }, s.extract),
    s.url ? h('div', { class: 'source' },
      h('a', { class: 'pill-btn ghost', href: s.url, target: '_blank', rel: 'noopener' }, 'Read more', svg(EXTERNAL)),
      h('span', { class: 'muted small' }, 'Wikipedia, CC BY-SA')) : null,
  ].filter(Boolean));

  // photos from Wikimedia Commons: around the car for the town, around the article for a nearby place
  const at = selected.kind === 'around'
    ? (Number.isFinite(item.lat) ? { lat: item.lat, lon: item.lon, radius: 2000 } : null)
    : (selected.level === 'town' && loc ? { lat: loc.lat, lon: loc.lon, radius: 5000 } : null);
  if (!at) return;
  let photos;
  try { photos = await photosNear(at); } catch { return; }
  if (token !== detailToken || !photos.length) return;

  // no real photo from Wikipedia (none, or only a location map): lead with the nearest one
  if (!s.image || /\.svg/i.test(s.image)) {
    const p = photos[0];
    const fig = h('figure', { class: 'detail-hero' },
      h('img', { src: p.medium, alt: p.title, onclick: () => openLightbox(photos, 0) }),
      h('figcaption', {}, [p.artist, p.license].filter(Boolean).join(' · ')));
    if (hero) hero.replaceWith(fig); else box.prepend(fig);
  }
  box.append(h('section', { class: 'photos' },
    h('h2', {}, 'Photos nearby ', h('small', {}, '· Wikimedia Commons')),
    h('div', { class: 'photo-strip' }, photos.map((p, i) => h('button', {
      style: `background-image:url("${p.small}")`, 'aria-label': p.title, title: p.title,
      onclick: () => openLightbox(photos, i),
    })))));
}

// ---- photos (Wikimedia Commons) + viewer -----------------------------------
const photoReqs = new Map();
function photosNear({ lat, lon, radius }) {
  const url = `/api/commons/near?lat=${lat.toFixed(3)}&lon=${lon.toFixed(3)}&radius=${radius}`;
  if (!photoReqs.has(url)) {
    const p = fetch(url).then((r) => (r.ok ? r.json() : Promise.reject(new Error(r.status))));
    p.catch(() => photoReqs.delete(url));
    photoReqs.set(url, p);
  }
  return photoReqs.get(url);
}

let lb = { photos: [], i: 0 };
function openLightbox(photos, i) { lb = { photos, i }; renderLightbox(); $('lightbox').hidden = false; }
function closeLightbox() { $('lightbox').hidden = true; $('lightboxImg').removeAttribute('src'); }
function stepLightbox(n) {
  const i = lb.i + n;
  if (i < 0 || i >= lb.photos.length) return;
  lb.i = i; renderLightbox();
}
function renderLightbox() {
  const p = lb.photos[lb.i];
  $('lightboxImg').src = p.large;
  $('lightboxTitle').textContent = p.title;
  $('lightboxCredit').textContent = [p.artist && `Photo: ${p.artist}`, p.license, 'Wikimedia Commons'].filter(Boolean).join(' · ');
  $('lbPrev').hidden = lb.i === 0;
  $('lbNext').hidden = lb.i >= lb.photos.length - 1;
}
$('lightbox').addEventListener('click', (e) => { if (!e.target.closest('.lightbox-nav')) closeLightbox(); });
$('lbPrev').addEventListener('click', () => stepLightbox(-1));
$('lbNext').addEventListener('click', () => stepLightbox(1));
document.addEventListener('keydown', (e) => {
  if ($('lightbox').hidden) return;
  if (e.key === 'Escape') closeLightbox();
  if (e.key === 'ArrowLeft') stepLightbox(-1);
  if (e.key === 'ArrowRight') stepLightbox(1);
});
let swipeX = null;
$('lightbox').addEventListener('touchstart', (e) => { swipeX = e.touches[0].clientX; }, { passive: true });
$('lightbox').addEventListener('touchend', (e) => {
  if (swipeX === null) return;
  const dx = e.changedTouches[0].clientX - swipeX;
  swipeX = null;
  if (Math.abs(dx) > 50) { e.preventDefault(); stepLightbox(dx < 0 ? 1 : -1); }
});

// ---- around you -------------------------------------------------------------
async function refreshAround() {
  try {
    const fb = place?.localLang ? `&fallback=${place.localLang}` : '';
    const res = await fetch(`/api/wiki/around?lat=${loc.lat}&lon=${loc.lon}&lang=${wikiLang()}${fb}`);
    if (!res.ok) throw new Error(res.status);
    around = await res.json();
    renderAround();
    return true;
  } catch (err) {
    console.warn('around lookup failed', err);
    if (!around.length) $('aroundList').replaceChildren(h('li', { class: 'muted empty' }, 'Lookup failed, retrying…'));
    return false;
  }
}

function fmtDistance(m) {
  if (settings.units === 'mph') {
    const mi = m / 1609.344;
    return mi < 0.1 ? `${Math.round(m * 3.281)} ft` : `${mi < 10 ? mi.toFixed(1) : Math.round(mi)} mi`;
  }
  return m < 1000 ? `${Math.round(m / 10) * 10} m` : `${m < 10000 ? (m / 1000).toFixed(1) : Math.round(m / 1000)} km`;
}

function selectAround(a) { selected = { kind: 'around', item: a }; renderPlace(); renderAround(); renderDetail(); }

// rows for an "around you" list, nearest first; skip: articles already shown as the place levels
function aroundRows(limit, { skipLevels = false, onPick = selectAround } = {}) {
  const hd = Number.isFinite(loc.heading) ? loc.heading : null;
  const levelNames = new Set((place?.levels || []).map((l) => l.name.toLowerCase()));
  return around
    .filter((a) => !skipLevels || !levelNames.has(a.title.toLowerCase()))
    .map((a) => ({ a, d: metresBetween(loc, a), b: bearing(loc, a) }))
    .sort((x, y) => x.d - y.d)
    .slice(0, limit)
    .map(({ a, d, b }) => {
      // arrow points where it is relative to the car when we know the heading, else north-up
      const rot = hd === null ? b : b - hd;
      const isActive = selected.kind === 'around' && selected.item.title === a.title && selected.item.lang === a.lang;
      return h('li', {}, h('button', {
        class: `around-item${isActive ? ' active' : ''}`,
        onclick: () => onPick(a),
      },
      h('span', { class: 'thumb', style: a.image ? `background-image:url("${encodeURI(a.image)}")` : '' }, a.image ? null : svg(PIN)),
      h('span', { class: 't' }, h('div', {}, a.title), h('div', { class: 'd' }, a.description || '')),
      h('span', { class: 'dir' }, (() => { const s = svg(ARROW); s.style.transform = `rotate(${rot}deg)`; return s; })(),
        fmtDistance(d), hd === null ? compass(b) : null)));
    });
}

function renderAround() {
  const list = $('aroundList');
  if (!loc || !around.length) {
    if (aroundAt && !around.length) list.replaceChildren(h('li', { class: 'muted empty' }, 'No Wikipedia articles within 10 km.'));
    $('hereAround').hidden = true;
    return;
  }
  list.replaceChildren(...aroundRows(30));
  // Drive's "You're in" card: the nearest few, minus the town itself (the card already shows it)
  const home = aroundRows(8, { skipLevels: true, onPick: (a) => { selectAround(a); showPage('explore'); } });
  $('hereAround').hidden = !home.length;
  $('hereAroundList').replaceChildren(...home);
}

// ---- radio ------------------------------------------------------------------
let stations = [];
let current = null; // station playing
const player = $('player');

async function refreshRadio(country) {
  $('radioTitle').textContent = `Local radio · ${country}`;
  try {
    const res = await fetch(`/api/radio?country=${country}`);
    if (!res.ok) throw new Error(res.status);
    stations = await res.json();
  } catch (err) {
    console.warn('radio lookup failed', err);
    stations = [];
  }
  renderStations();
}

function initials(name) {
  return name.replace(/[^\p{L}\p{N} ]/gu, ' ').trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '♪';
}
function artFor(s, el) {
  el.textContent = initials(s.name);
  el.style.backgroundImage = '';
  if (!s.favicon) return;
  const img = new Image();
  img.onload = () => { if (img.naturalWidth > 16) { el.textContent = ''; el.style.backgroundImage = `url("${encodeURI(s.favicon)}")`; } };
  img.src = s.favicon;
}

function renderStations() {
  const grid = $('stationGrid');
  if (!stations.length) { grid.replaceChildren(h('div', { class: 'muted' }, 'No stations found for this country.')); return; }
  grid.replaceChildren(...stations.map((s) => {
    const art = h('div', { class: 'station-art' });
    artFor(s, art);
    return h('button', { class: `panel station${current && current.url === s.url ? ' active' : ''}`, onclick: () => play(s) },
      art,
      h('div', { class: 'nm' }, s.name),
      h('div', { class: 'meta' }, h('span', {}, s.bitrate ? `${s.bitrate} kbps` : ''), current && current.url === s.url ? h('span', { class: 'eq' }, h('i'), h('i'), h('i')) : null));
  }));
}

function play(s) {
  if (current && current.url === s.url) return stop();
  current = s;
  player.src = s.url;
  player.play().catch((err) => console.warn('playback blocked until user interacts', err));
  renderPlaying();
}
function stop() {
  player.pause();
  player.removeAttribute('src');
  player.load();
  current = null;
  renderPlaying();
}
player.addEventListener('error', () => {
  if (!current) return;
  $('playingSub').textContent = 'Stream failed. Try another station.';
});

function renderPlaying() {
  const on = !!current;
  $('playingCard').classList.toggle('is-playing', on);
  $('playingName').textContent = on ? current.name : 'Nothing playing';
  $('playingSub').textContent = on ? (current.tags || '').split(',').slice(0, 3).join(' · ') || 'Live' : 'Pick a local station';
  if (on) artFor(current, $('playingArt')); else { $('playingArt').textContent = '♪'; $('playingArt').style.backgroundImage = ''; }
  $('sbPlaying').hidden = !on;
  $('sbPlayingName').textContent = on ? current.name : '';
  $('stopBtn').hidden = !on;
  renderStations();
}
$('playingBtn').addEventListener('click', () => (current ? stop() : showPage('radio')));
$('stopBtn').addEventListener('click', stop);
$('sbPlaying').addEventListener('click', () => showPage('radio'));

// ---- wiring -----------------------------------------------------------------
function openTown() { selected = { kind: 'level', level: 'town' }; renderPlace(); renderAround(); renderDetail(); showPage('explore'); }
$('hereHead').addEventListener('click', openTown);
$('hereCta').addEventListener('click', openTown);
$('sbPlace').addEventListener('click', () => { if (place) { selected = { kind: 'level', level: 'town' }; renderPlace(); renderDetail(); showPage('explore'); } });

$('langSelect').value = settings.lang;
$('langSelect').addEventListener('change', () => {
  settings.lang = $('langSelect').value;
  store.set('lang', settings.lang);
  summaries.clear();
  if (loc) { placeAt = null; aroundAt = null; retryAt = 0; onLocation(loc); }
});

// optional deep link: #page=explore&skin=retro (handy as a bookmark per device)
const hashOpts = new URLSearchParams(location.hash.slice(1));
buildSkinPicker();
applySkin(hashOpts.get('skin') || settings.skin);
renderUnits();
renderPlaying();
syncFullscreen();
showPage(hashOpts.get('page') || store.get('page', 'home'));
connectWs();

// ---- Settings: connect another device + About -------------------------------
(async function loadInfo() {
  let info;
  try { info = await (await fetch('/api/info')).json(); } catch { return; }
  $('aboutVersion').textContent = info.version ? `v${info.version}` : '';
  for (const [id, url] of [['aboutRepo', info.repo], ['aboutDonate', info.donateUrl]]) {
    if (!url) continue;
    $(id).querySelector('a').href = url;
    $(id).hidden = false;
  }
  const urls = info.lanUrls || [];
  if (!urls.length) return;
  $('connectQr').src = '/api/connect-qr.svg';
  $('connectUrl').textContent = urls[0];
  if (urls.length > 1) {
    $('connectOther').textContent = `Not working? This PC also answers on ${urls.slice(1).join(', ')}.`;
    $('connectOther').hidden = false;
  }
  $('connectBlock').hidden = false;
})();
