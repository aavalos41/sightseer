import express from 'express';
import { createServer } from 'http';
import { WebSocketServer } from 'ws';
import dgram from 'dgram';
import { spawn } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import QRCode from 'qrcode';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// ---- config -----------------------------------------------------------
const HTTP_PORT = process.env.PORT || 8080;
const OUTGAUGE_PORT = process.env.OUTGAUGE_PORT || 4444; // must match BeamNG's Options > Other > Protocols > OutGauge UDP port
// Live lat/lon from the beamng-mod/ add-on (reads BeamNG.Earth's own api.pose()); must match its settings
const POSITION_PORT = Number(process.env.POSITION_PORT || 4445);
// BeamNG.Earth saves the car's position here itself (every ~60 s once moved 100 m, on teleport and on exit)
const EARTH_LASTPOS_FILE = process.env.BEAMNG_EARTH_LASTPOS
  || (process.env.LOCALAPPDATA
    ? path.join(process.env.LOCALAPPDATA, 'BeamNG', 'BeamNG.drive', 'current', 'settings', 'beamngEarth_lastpos.json')
    : null);
const LIVE_STALE_MS = 10_000; // live feed silent this long -> the saved-position file may take over again
const RADIO_BROWSER_BASE = 'https://de1.api.radio-browser.info/json';
const PKG = JSON.parse(fs.readFileSync(path.join(__dirname, 'package.json'), 'utf8'));
const REPO_URL = 'https://github.com/aavalos41/sightseer';
// Nominatim's and Wikimedia's usage policies ask every app to identify itself with a contact point
const USER_AGENT = `sightseer/${PKG.version} (+${REPO_URL})`;
// Optional "Support" link shown in Settings > About; hidden while empty
const DONATE_URL = process.env.DONATE_URL ?? 'https://ko-fi.com/funwithalf';

// ---- shared state -------------------------------------------------------
let lastTelemetry = null;
// { lat, lon, heading, source: 'live' | 'earth-file' | 'manual', label, setAt }
let lastLocation = null;
let lastLiveAt = 0;
// the game's clock and weather from the live add-on: { clockH, clockRate, utcOffset, weather, at }
let lastWorld = null;
let radioCache = { key: null, data: null, at: 0 };

// ---- OutGauge UDP listener ----------------------------------------------
// Packet layout follows the classic OutGauge struct BeamNG also implements:
// https://documentation.beamng.com/modding/protocols/
function parseOutGauge(buf) {
  if (buf.length < 92) return null; // too short to be a real packet
  let o = 0;
  const time = buf.readUInt32LE(o); o += 4;
  const car = buf.toString('ascii', o, o + 4).replace(/\0.*$/, ''); o += 4;
  const flags = buf.readUInt16LE(o); o += 2;
  const gear = buf.readInt8(o); o += 1;
  const plid = buf.readUInt8(o); o += 1;
  const speed = buf.readFloatLE(o); o += 4; // m/s
  const rpm = buf.readFloatLE(o); o += 4;
  const turbo = buf.readFloatLE(o); o += 4;
  const engTemp = buf.readFloatLE(o); o += 4;
  const fuel = buf.readFloatLE(o); o += 4;
  const oilPressure = buf.readFloatLE(o); o += 4;
  const oilTemp = buf.readFloatLE(o); o += 4;
  const dashLights = buf.readUInt32LE(o); o += 4;
  const showLights = buf.readUInt32LE(o); o += 4;
  const throttle = buf.readFloatLE(o); o += 4;
  const brake = buf.readFloatLE(o); o += 4;
  const clutch = buf.readFloatLE(o); o += 4;
  const display1 = buf.toString('ascii', o, o + 16).replace(/\0.*$/, ''); o += 16;
  const display2 = buf.toString('ascii', o, o + 16).replace(/\0.*$/, ''); o += 16;

  return {
    time, car, gear, plid,
    speedKph: speed * 3.6,
    rpm, turbo, engTemp,
    fuelPct: fuel * 100,
    oilPressure, oilTemp,
    throttlePct: throttle * 100,
    brakePct: brake * 100,
    clutchPct: clutch * 100,
    display1, display2,
    receivedAt: Date.now(),
  };
}

const udp = dgram.createSocket('udp4');
udp.on('message', (msg) => {
  const parsed = parseOutGauge(msg);
  if (!parsed) return;
  lastTelemetry = parsed;
  broadcast({ type: 'telemetry', data: parsed });
});
udp.on('error', (err) => {
  console.error('UDP listener error:', err.message);
});
udp.bind(OUTGAUGE_PORT, () => {
  console.log(`Listening for OutGauge UDP telemetry on port ${OUTGAUGE_PORT}`);
});

// ---- HTTP + WebSocket ----------------------------------------------------
const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

const server = createServer(app);
const wss = new WebSocketServer({ server });
wss.on('error', () => {}); // ws repeats the HTTP server's errors here; server.on('error') below reports them

function broadcast(msg) {
  const payload = JSON.stringify(msg);
  for (const client of wss.clients) {
    if (client.readyState === 1) client.send(payload);
  }
}

wss.on('connection', (ws) => {
  // send current state immediately so a newly-opened tablet tab isn't blank
  if (lastTelemetry) ws.send(JSON.stringify({ type: 'telemetry', data: lastTelemetry }));
  if (lastLocation) ws.send(JSON.stringify({ type: 'location', data: lastLocation }));
  if (lastWorld && Date.now() - lastWorld.at < LIVE_STALE_MS) ws.send(JSON.stringify({ type: 'world', data: lastWorld }));
});

// ---- location -----------------------------------------------------------
// Three sources, best first:
//   live       — beamng-mod/ add-on, ~1 Hz over UDP (BeamNG.Earth's api.pose())
//   earth-file — BeamNG.Earth's own beamngEarth_lastpos.json, ~once a minute while driving, zero install
//   manual     — typed into the UI; the next automatic update replaces it
function validLatLon(lat, lon) {
  return Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180;
}

function setLocation({ lat, lon, heading = null, label = null }, source) {
  lastLocation = {
    lat, lon,
    heading: Number.isFinite(heading) ? heading : null,
    label, source, setAt: Date.now(),
  };
  broadcast({ type: 'location', data: lastLocation });
  return lastLocation;
}

// live feed from the add-on
const posUdp = dgram.createSocket('udp4');
posUdp.on('message', (msg) => {
  let p;
  try { p = JSON.parse(msg.toString('utf8')); } catch { return; }
  if (!p || !validLatLon(p.lat, p.lon)) return;
  if (!lastLiveAt) console.log('Live position feed from BeamNG.Earth connected');
  lastLiveAt = Date.now();
  setLocation({ lat: p.lat, lon: p.lon, heading: p.heading }, 'live');
  if (Number.isFinite(p.clockH) || (p.weather && typeof p.weather === 'object')) {
    lastWorld = {
      clockH: Number.isFinite(p.clockH) ? p.clockH : null,
      clockRate: Number.isFinite(p.clockRate) ? p.clockRate : 0,
      utcOffset: Number.isFinite(p.utcOffset) ? p.utcOffset : null,
      weather: p.weather && typeof p.weather === 'object' ? p.weather : null,
      at: Date.now(),
    };
    broadcast({ type: 'world', data: lastWorld });
  }
});
posUdp.on('error', (err) => console.error('Position UDP listener error:', err.message));
posUdp.bind(POSITION_PORT, () => {
  console.log(`Listening for live BeamNG.Earth position on UDP port ${POSITION_PORT}`);
});

// BeamNG.Earth's saved position file
function readEarthLastPos() {
  if (Date.now() - lastLiveAt < LIVE_STALE_MS) return; // live feed is better; ignore the file
  let data;
  try { data = JSON.parse(fs.readFileSync(EARTH_LASTPOS_FILE, 'utf8')); } catch { return; } // missing / mid-write
  if (!data || !validLatLon(data.lat, data.lon)) return;
  if (lastLocation && lastLocation.lat === data.lat && lastLocation.lon === data.lon) return;
  setLocation({ lat: data.lat, lon: data.lon, heading: data.heading }, 'earth-file');
}
if (EARTH_LASTPOS_FILE) {
  readEarthLastPos();
  fs.watchFile(EARTH_LASTPOS_FILE, { interval: 2000 }, (curr, prev) => {
    if (curr.mtimeMs !== prev.mtimeMs) readEarthLastPos();
  });
  console.log(`Watching BeamNG.Earth saved position: ${EARTH_LASTPOS_FILE}`);
}

app.post('/api/location', (req, res) => {
  const { lat, lon, label } = req.body || {};
  if (typeof lat !== 'number' || typeof lon !== 'number' || !validLatLon(lat, lon)) {
    return res.status(400).json({ error: 'lat must be -90..90 and lon -180..180' });
  }
  res.json(setLocation({ lat, lon, label: label || null }, 'manual'));
});

app.get('/api/location', (_req, res) => {
  res.json(lastLocation || {});
});

// ---- places: where am I, and what is there to read about it ----------
// Nominatim (OpenStreetMap) names the town / district / region / country and gives each one's Wikidata ID;
// Wikidata maps that to a Wikipedia article in the reader's language; Wikipedia gives the summary and the
// geotagged articles around the car. All free; Nominatim allows 1 request/second, so its calls are queued.
let nominatimChain = Promise.resolve();
function nominatimReverse(params) {
  const run = nominatimChain.then(async () => {
    const qs = new URLSearchParams({ format: 'jsonv2', ...params });
    return getJson(`https://nominatim.openstreetmap.org/reverse?${qs}`);
  });
  nominatimChain = run.catch(() => {}).then(() => new Promise((r) => setTimeout(r, 1100)));
  return run;
}

async function getJson(url) {
  const r = await fetch(url, { headers: { 'User-Agent': USER_AGENT } });
  if (!r.ok) throw new Error(`${new URL(url).host} answered ${r.status}`);
  return r.json();
}

// small time-limited cache
function ttlCache(ms, max = 500) {
  const m = new Map();
  return {
    get(k) { const e = m.get(k); return e && Date.now() - e.at < ms ? e.v : undefined; },
    set(k, v) { m.set(k, { v, at: Date.now() }); if (m.size > max) m.delete(m.keys().next().value); },
  };
}

const LANG_RE = /^[a-z]{2,3}$/;
const placeCache = ttlCache(10 * 60_000);
const levelCache = ttlCache(24 * 60 * 60_000);   // `${lang}|${level}|${cc}|${name}` -> level entry
const sitelinkCache = ttlCache(24 * 60 * 60_000); // Q-id -> { enwiki: title, ... }
const summaryCache = ttlCache(60 * 60_000);
const aroundCache = ttlCache(15 * 60_000);

// The address's names per level, and the Nominatim zoom that returns that level's own object.
function levelsOf(a) {
  return [
    ['town', a.city || a.town || a.village || a.hamlet || a.suburb, a.city ? 10 : a.town ? 12 : 13],
    ['district', a.county || a.municipality || a.state_district || a.city_district, 8],
    ['region', a.state || a.province || a.region, 5],
    ['country', a.country, 3],
  ].filter(([, name]) => name);
}

app.get('/api/place', async (req, res) => {
  const lat = parseFloat(req.query.lat);
  const lon = parseFloat(req.query.lon);
  const lang = LANG_RE.test(req.query.lang || '') ? req.query.lang : 'en';
  if (!validLatLon(lat, lon)) return res.status(400).json({ error: 'lat and lon query params required' });

  const key = `${lang}|${lat.toFixed(3)},${lon.toFixed(3)}`;
  const hit = placeCache.get(key);
  if (hit) return res.json(hit);

  try {
    const here = await nominatimReverse({ lat, lon, zoom: 18, addressdetails: 1, 'accept-language': lang });
    const a = here.address || {};
    const countryCode = (a.country_code || '').toUpperCase();
    const levels = [];
    let localLang = null;
    for (const [level, name, zoom] of levelsOf(a)) {
      const k = `${lang}|${level}|${countryCode}|${name}`;
      let entry = levelCache.get(k);
      if (!entry) {
        entry = { level, name, wikidata: null, localWiki: null };
        try {
          const r = await nominatimReverse({ lat, lon, zoom, extratags: 1, 'accept-language': lang });
          // only trust the Wikidata ID if this zoom landed on the same place the address named
          if ((r.name || '').toLowerCase() === name.toLowerCase()) {
            entry.wikidata = r.extratags?.wikidata || null;
            entry.localWiki = r.extratags?.wikipedia || null; // e.g. "es:Provincia de Panamá"
          }
          levelCache.set(k, entry);
        } catch { /* not cached: retried on the next lookup */ }
      }
      if (entry.localWiki && !localLang) localLang = entry.localWiki.split(':')[0];
      levels.push(entry);
    }
    const data = { levels, countryCode, road: a.road || null, localLang };
    placeCache.set(key, data);
    res.json(data);
  } catch (err) {
    console.error('place lookup failed:', err.message);
    res.status(502).json({ error: 'lookup failed', detail: err.message });
  }
});

// how far a matching article's coordinates may sit from the car, per place level
const MAX_KM = { town: 25, district: 80, region: 400, country: 2500 };
function kmBetween(a, b) {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad, dLon = (b.lon - a.lon) * rad;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(x));
}

// One Wikipedia summary, by Wikidata ID (in the first language that has it), exact title, or search.
app.get('/api/wiki/summary', async (req, res) => {
  const { wikidata, title, q } = req.query;
  const langs = [...new Set([req.query.lang, req.query.fallback, 'en'])].filter((l) => LANG_RE.test(l || ''));
  try {
    let pick = null;
    if (/^Q\d+$/.test(wikidata || '')) {
      let links = sitelinkCache.get(wikidata);
      if (!links) {
        const j = await getJson(`https://www.wikidata.org/w/api.php?action=wbgetentities&ids=${wikidata}&props=sitelinks&format=json`);
        links = Object.fromEntries(Object.entries(j.entities?.[wikidata]?.sitelinks || {}).map(([s, l]) => [s, l.title]));
        sitelinkCache.set(wikidata, links);
      }
      const l = langs.find((x) => links[`${x}wiki`]);
      if (l) pick = { lang: l, title: links[`${l}wiki`] };
    }
    if (!pick && title) pick = { lang: langs[0] || 'en', title: String(title) };
    if (!pick && q) {
      // A name search alone lands on disambiguation pages, people and namesakes abroad:
      // keep only geotagged, non-disambiguation articles close enough to where the car is.
      const [nLat, nLon] = String(req.query.near || '').split(',').map(Number);
      const near = validLatLon(nLat, nLon) ? { lat: nLat, lon: nLon } : null;
      const maxKm = MAX_KM[req.query.level] || MAX_KM.town;
      for (const l of langs) {
        const qs = new URLSearchParams({
          action: 'query', generator: 'search', gsrsearch: String(q), gsrlimit: '10',
          prop: 'coordinates|pageprops', ppprop: 'disambiguation', colimit: 'max',
          format: 'json', formatversion: '2',
        });
        const j = await getJson(`https://${l}.wikipedia.org/w/api.php?${qs}`);
        const best = (j.query?.pages || [])
          .filter((p) => !p.pageprops || !('disambiguation' in p.pageprops))
          .filter((p) => !near || (p.coordinates?.[0] && kmBetween(near, p.coordinates[0]) <= maxKm))
          .sort((a, b) => a.index - b.index)[0];
        if (best) { pick = { lang: l, title: best.title }; break; }
      }
    }
    if (!pick) return res.json({ none: true });

    const key = `${pick.lang}:${pick.title}`;
    let data = summaryCache.get(key);
    if (!data) {
      const s = await getJson(`https://${pick.lang}.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(pick.title.replace(/ /g, '_'))}`);
      // a "may refer to" list is never the answer
      data = s.type === 'disambiguation' ? { none: true } : {
        title: s.title,
        description: s.description || null,
        extract: s.extract || '',
        image: s.thumbnail?.source || null,
        url: s.content_urls?.mobile?.page || s.content_urls?.desktop?.page || null,
        lang: pick.lang,
      };
      summaryCache.set(key, data);
    }
    res.json(data);
  } catch (err) {
    console.error('wiki summary failed:', err.message);
    res.status(502).json({ error: 'lookup failed', detail: err.message });
  }
});

// Geotagged Wikipedia articles within 10 km (the API's maximum); topped up from the local-language wiki if thin.
app.get('/api/wiki/around', async (req, res) => {
  const lat = parseFloat(req.query.lat);
  const lon = parseFloat(req.query.lon);
  if (!validLatLon(lat, lon)) return res.status(400).json({ error: 'lat and lon query params required' });
  const lang = LANG_RE.test(req.query.lang || '') ? req.query.lang : 'en';
  const fallback = LANG_RE.test(req.query.fallback || '') && req.query.fallback !== lang ? req.query.fallback : null;

  const key = `${lang}|${fallback}|${lat.toFixed(2)},${lon.toFixed(2)}`;
  const hit = aroundCache.get(key);
  if (hit) return res.json(hit);

  const geo = async (l) => {
    const qs = new URLSearchParams({
      action: 'query', generator: 'geosearch', ggscoord: `${lat}|${lon}`, ggsradius: '10000', ggslimit: '40',
      prop: 'coordinates|description|pageimages', piprop: 'thumbnail', pithumbsize: '160',
      colimit: 'max', pilimit: 'max', // (both default to 10 pages, which cut the list short)
      format: 'json', formatversion: '2',
    });
    const j = await getJson(`https://${l}.wikipedia.org/w/api.php?${qs}`);
    return (j.query?.pages || []).filter((p) => p.coordinates?.[0]).map((p) => ({
      title: p.title, lang: l, description: p.description || null,
      lat: p.coordinates[0].lat, lon: p.coordinates[0].lon, image: p.thumbnail?.source || null,
    }));
  };
  try {
    let items = await geo(lang);
    if (items.length < 8 && fallback) {
      // the same place in the other language sits at the same coordinates: keep the reader's language
      const near = (p, q) => Math.abs(p.lat - q.lat) < 0.001 && Math.abs(p.lon - q.lon) < 0.001;
      const extra = await geo(fallback).catch(() => []);
      items = items.concat(extra.filter((e) => !items.some((i) => near(i, e))));
    }
    aroundCache.set(key, items);
    res.json(items);
  } catch (err) {
    console.error('wiki around failed:', err.message);
    res.status(502).json({ error: 'lookup failed', detail: err.message });
  }
});

// ---- photos: geotagged, openly licensed files on Wikimedia Commons ----
// Returns photos (not maps, flags or emblems) near a point, nearest first, with the credit their licence asks for.
const photoCache = ttlCache(30 * 60_000);
const NOT_A_PHOTO = /\b(map|mapa|karte|carte|location|locator|flag|bandera|coat of arms|escudo|logo|seal|diagram)\b/i;
const stripTags = (html) => String(html || '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
// a Commons thumbnail w pixels wide, built from the original's URL (the original itself if it's no wider)
// (w: one of Wikimedia's standard thumbnail widths, which are served from cache: 330, 500, 960, 1280)
function commonsThumb(ii, w) {
  const original = ii.url.split('?')[0]; // drop the utm_* tracking suffix
  if (!ii.width || ii.width <= w) return original;
  const m = original.match(/^(https:\/\/upload\.wikimedia\.org\/wikipedia\/commons)\/([0-9a-f])\/([0-9a-f]{2})\/([^/]+)$/);
  return m ? `${m[1]}/thumb/${m[2]}/${m[3]}/${m[4]}/${w}px-${m[4]}` : original;
}

app.get('/api/commons/near', async (req, res) => {
  const lat = parseFloat(req.query.lat);
  const lon = parseFloat(req.query.lon);
  const radius = Math.max(100, Math.min(10000, parseInt(req.query.radius, 10) || 5000));
  if (!validLatLon(lat, lon)) return res.status(400).json({ error: 'lat and lon query params required' });

  const key = `${lat.toFixed(3)},${lon.toFixed(3)},${radius}`;
  const hit = photoCache.get(key);
  if (hit) return res.json(hit);

  try {
    const qs = new URLSearchParams({
      action: 'query', generator: 'geosearch', ggsnamespace: '6', ggscoord: `${lat}|${lon}`,
      ggsradius: String(radius), ggslimit: '40',
      prop: 'imageinfo|coordinates', iiprop: 'url|mime|size|extmetadata',
      iiextmetadatafilter: 'ObjectName|Artist|LicenseShortName', colimit: 'max',
      format: 'json', formatversion: '2',
    });
    const j = await getJson(`https://commons.wikimedia.org/w/api.php?${qs}`);
    const d2 = (p) => {
      const c = p.coordinates?.[0];
      return c ? (c.lat - lat) ** 2 + ((c.lon - lon) * Math.cos(lat * Math.PI / 180)) ** 2 : Infinity;
    };
    const pages = (j.query?.pages || []).sort((a, b) => d2(a) - d2(b)); // nearest first
    const photos = pages.map((p) => {
      const ii = p.imageinfo?.[0];
      if (!ii || !/^image\/(jpeg|png|webp)$/.test(ii.mime) || !ii.url) return null;
      if (NOT_A_PHOTO.test(p.title)) return null;
      const m = ii.extmetadata || {};
      return {
        title: stripTags(m.ObjectName?.value) || p.title.replace(/^File:/, '').replace(/\.[a-z]+$/i, ''),
        large: commonsThumb(ii, 1280),
        medium: commonsThumb(ii, 500),
        small: commonsThumb(ii, 330),
        page: ii.descriptionurl,
        artist: stripTags(m.Artist?.value) || null,
        license: stripTags(m.LicenseShortName?.value) || null,
        lat: p.coordinates?.[0]?.lat ?? null,
        lon: p.coordinates?.[0]?.lon ?? null,
      };
    }).filter(Boolean).slice(0, 24);
    photoCache.set(key, photos);
    res.json(photos);
  } catch (err) {
    console.error('commons lookup failed:', err.message);
    res.status(502).json({ error: 'lookup failed', detail: err.message });
  }
});

// ---- local radio via radio-browser.info ---------------------------------
app.get('/api/radio', async (req, res) => {
  const countryCode = (req.query.country || '').toUpperCase();
  if (!countryCode || countryCode.length !== 2) {
    return res.status(400).json({ error: 'country query param (ISO-3166 alpha-2) required' });
  }

  const key = countryCode;
  if (radioCache.key === key && Date.now() - radioCache.at < 10 * 60_000) {
    return res.json(radioCache.data);
  }

  try {
    const url = `${RADIO_BROWSER_BASE}/stations/bycountrycodeexact/${countryCode}?order=clickcount&reverse=true&limit=12`;
    const r = await fetch(url, { headers: { 'User-Agent': USER_AGENT } });
    const stations = await r.json();
    const data = stations.map((s) => ({
      name: s.name,
      url: s.url_resolved || s.url,
      tags: s.tags,
      favicon: s.favicon || null,
      bitrate: s.bitrate,
    }));
    radioCache = { key, data, at: Date.now() };
    res.json(data);
  } catch (err) {
    console.error('radio lookup failed:', err.message);
    res.status(502).json({ error: 'lookup failed', detail: err.message });
  }
});

// ---- connecting other devices -------------------------------------------
// This PC's addresses on the local network, likeliest first: a real Wi-Fi/Ethernet adapter
// on a home range, then anything else. VPN tunnels and virtual adapters (WSL, Hyper-V,
// VirtualBox) go last: tunnels have no hardware address, and a tablet can't reach them.
const VIRTUAL_NIC = /vethernet|virtualbox|vmware|hyper-v|wsl|docker|loopback|tailscale|zerotier|vpn|nord|wireguard|proton|mullvad|express|tunnel|\btap\b|\btun\b|^wg\d/i;
function lanUrls() {
  const found = [];
  for (const [name, addrs] of Object.entries(os.networkInterfaces())) {
    for (const a of addrs || []) {
      if (a.family !== 'IPv4' && a.family !== 4) continue;
      if (a.internal || a.address.startsWith('169.254.')) continue;
      const virtual = VIRTUAL_NIC.test(name) || /^(00:){5}00$/.test(a.mac || '');
      const physical = /wi-?fi|wlan|wireless|ethernet|^eth|^en/i.test(name);
      const home = /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(a.address);
      found.push({ url: `http://${a.address}:${HTTP_PORT}`, rank: (virtual ? 4 : 0) + (physical ? 0 : 2) + (home ? 0 : 1) });
    }
  }
  return found.sort((x, y) => x.rank - y.rank).map((f) => f.url);
}

app.get('/api/info', (req, res) => {
  res.json({ version: PKG.version, repo: REPO_URL, donateUrl: DONATE_URL || null, lanUrls: lanUrls() });
});

// QR code of one of this PC's LAN addresses (never an arbitrary URL), for a tablet's camera to open
app.get('/api/connect-qr.svg', async (req, res) => {
  const urls = lanUrls();
  const url = urls[Number(req.query.i) || 0] || urls[0];
  if (!url) return res.status(404).end();
  const svgText = await QRCode.toString(url, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' });
  res.type('image/svg+xml').set('Cache-Control', 'no-store').send(svgText);
});

// `--open` (used by "Start Sightseer.bat"): show the page with the tablet QR code on this PC
const OPEN_BROWSER = process.argv.includes('--open');
const SETTINGS_URL = `http://localhost:${HTTP_PORT}/#page=settings`;
function openBrowser(url) {
  const [cmd, args] = process.platform === 'win32' ? ['cmd', ['/c', 'start', '""', url]]
    : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  try { spawn(cmd, args, { detached: true, stdio: 'ignore', windowsVerbatimArguments: true }).unref(); } catch { /* the URL is printed anyway */ }
}

server.on('error', (err) => {
  if (err.code !== 'EADDRINUSE') throw err;
  console.log(`\nPort ${HTTP_PORT} is already in use: Sightseer is probably running already (in another window).`);
  console.log(`Open ${SETTINGS_URL} to use it, or close that window first.`);
  if (OPEN_BROWSER) openBrowser(SETTINGS_URL);
  process.exitCode = 1;
  setTimeout(() => process.exit(1), 300);
});

server.listen(HTTP_PORT, '0.0.0.0', async () => {
  const urls = lanUrls();
  console.log('');
  console.log(`Sightseer ${PKG.version}, for BeamNG.Earth`);
  console.log(`  On this PC:          http://localhost:${HTTP_PORT}`);
  if (OPEN_BROWSER) openBrowser(SETTINGS_URL);
  if (!urls.length) {
    console.log('  No network address found: connect this PC to your WiFi or router to use a tablet.');
    return;
  }
  console.log(`  On a tablet/phone:   ${urls[0]}`);
  for (const u of urls.slice(1)) console.log(`  (or, on another network adapter: ${u})`);
  console.log('');
  console.log("  Scan with the tablet's camera (same WiFi as this PC):");
  console.log(await QRCode.toString(urls[0], { type: 'terminal', small: true }));
  console.log("  Page won't load on the tablet? Allow Node.js through Windows Firewall on private networks.");
  console.log('');
});
