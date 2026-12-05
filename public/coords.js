// Lenient coordinate parser for the manual location box. Accepts, among others:
//   8.924011, -78.401142            (decimal, lat then lon — Google Maps style)
//   8.924011 N, 78.401142 W         (hemisphere letters after...)
//   N 8.924011 W 78.401142          (...or before)
//   8°55'26.4"N 78°24'04.1"W        (degrees, minutes, seconds)
//   8 55.44 N 78 24.07 W            (degrees, decimal minutes)
//   78.401142 W 8.924011 N          (lon first is fine when letters say which is which)
//   https://www.google.com/maps/@8.924,-78.401,15z   or an openstreetmap.org #map=15/8.924/-78.401 link
// Returns { lat, lon } or { error }.
function parseCoords(input) {
  const raw = String(input || '').trim();
  if (!raw) return { error: 'Enter a location' };
  if (!/\d/.test(raw)) return { error: 'No numbers found — try 8.924 N, 78.401 W' };

  // --- links: pull the pair straight out of the URL
  if (/:\/\/|www\.|maps\./i.test(raw)) {
    const m = raw.match(/map=\d+(?:\.\d+)?\/(-?\d+(?:\.\d+)?)\/(-?\d+(?:\.\d+)?)/) // openstreetmap.org
      || raw.match(/@(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)/)                     // google @lat,lon
      || raw.match(/(-?\d{1,3}\.\d+)\s*(?:,|%2C)\s*(-?\d{1,3}\.\d+)/i);           // any lat,lon pair
    if (!m) return { error: "Couldn't find coordinates in that link" };
    return check(parseFloat(m[1]), parseFloat(m[2]));
  }

  // --- normalise: unicode primes/quotes, drop "lat"/"lon" words, uppercase
  let s = raw
    .replace(/[′’‘`´]/g, "'")
    .replace(/[″“”]/g, '"')
    .replace(/º/g, '°')
    .toUpperCase()
    .replace(/\b(LATITUDE|LONGITUDE|LAT|LON|LNG|LONG)\b\s*:?/g, ' ');

  // hemisphere letters standing on their own (not inside a word)
  const hemis = [...s.matchAll(/(?<![A-Z])[NSEW](?![A-Z])/g)];

  let parts;
  if (hemis.length === 2) {
    const [h1, h2] = hemis;
    const before = s.slice(0, h1.index);
    if (/\d/.test(before)) {
      // suffix style: "8.9 N 78.4 W"
      parts = [
        { text: before, hemi: h1[0] },
        { text: s.slice(h1.index + 1, h2.index), hemi: h2[0] },
      ];
    } else {
      // prefix style: "N 8.9 W 78.4"
      parts = [
        { text: s.slice(h1.index + 1, h2.index), hemi: h1[0] },
        { text: s.slice(h2.index + 1), hemi: h2[0] },
      ];
    }
  } else if (hemis.length === 0) {
    // no letters: split on a separator, else halve the numbers ("8 55 26 78 24 4")
    const sep = s.split(/[,;\/|]/).filter((p) => /\d/.test(p));
    if (sep.length === 2) {
      parts = sep.map((text) => ({ text, hemi: null }));
    } else {
      const nums = s.match(/-?\d+(?:\.\d+)?/g) || [];
      if (nums.length % 2 !== 0 || nums.length < 2 || nums.length > 6) {
        return { error: "Couldn't tell where latitude ends and longitude starts — add a comma or N/S/E/W" };
      }
      const half = nums.length / 2;
      parts = [
        { text: nums.slice(0, half).join(' '), hemi: null },
        { text: nums.slice(half).join(' '), hemi: null },
      ];
    }
  } else {
    return { error: 'Use one N/S and one E/W letter, or none' };
  }

  const a = toDegrees(parts[0]);
  const b = toDegrees(parts[1]);
  if (a.error) return a;
  if (b.error) return b;

  // letters decide which is which; without them, lat comes first
  const aIsLon = parts[0].hemi === 'E' || parts[0].hemi === 'W';
  const bIsLat = parts[1].hemi === 'N' || parts[1].hemi === 'S';
  if (parts[0].hemi && parts[1].hemi && aIsLon !== bIsLat) {
    return { error: 'Need one latitude (N/S) and one longitude (E/W)' };
  }
  return aIsLon ? check(b.value, a.value) : check(a.value, b.value);

  function toDegrees({ text, hemi }) {
    const nums = text.match(/-?\d+(?:\.\d+)?/g) || [];
    if (nums.length < 1 || nums.length > 3) return { error: `Couldn't read "${text.trim()}"` };
    const [d, m = 0, sec = 0] = nums.map(Number);
    if (m < 0 || m >= 60 || sec < 0 || sec >= 60) return { error: 'Minutes and seconds must be 0–59' };
    let value = Math.abs(d) + m / 60 + sec / 3600;
    if (nums[0].startsWith('-') || hemi === 'S' || hemi === 'W') value = -value;
    return { value };
  }

  function check(lat, lon) {
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return { error: "Couldn't read those numbers" };
    if (Math.abs(lat) > 90) return { error: `Latitude ${lat} is out of range (−90 to 90) — swapped?` };
    if (Math.abs(lon) > 180) return { error: `Longitude ${lon} is out of range (−180 to 180)` };
    return { lat, lon };
  }
}
