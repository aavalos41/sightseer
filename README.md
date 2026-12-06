# Sightseer, for BeamNG.Earth

A tablet companion for the BeamNG.Earth mod that tells you where you're
really driving: the town, region and country you're in, what Wikipedia says about
them, the interesting places within 10 km (with distance and direction from the car),
photos taken nearby, and the local radio stations. Your speed, gear and fuel are
there too.

It runs on the gaming PC and shows on any tablet, phone or laptop on the same WiFi,
so you never have to click away from BeamNG's window, and BeamNG doesn't minimise
itself when you do.

![Sightseer on a tablet beside the PC running BeamNG.Earth, showing the Wikipedia article for Church Rock, Arizona, near where the car is parked](docs/screenshots/setup.jpg)

[![Support me on Ko-fi](https://img.shields.io/badge/Ko--fi-support%20Sightseer-FF5E5B?logo=ko-fi&logoColor=white)](https://ko-fi.com/funwithalf)

## Screenshots

Driving around Edinburgh in BeamNG.Earth…

![A car parked on a hill above Edinburgh in BeamNG.Earth, at dusk](docs/screenshots/in-game-edinburgh.jpg)

…and what Sightseer shows on the tablet meanwhile:

| Drive | Explore |
| --- | --- |
| ![Drive screen: speed, gear, fuel, the Wikipedia summary for the City of Edinburgh and the nearest places of interest](docs/screenshots/drive.jpg) | ![Explore screen: town, region and country chips, the Edinburgh article with nearby Commons photos, and places within 10 km with distance and direction](docs/screenshots/explore.jpg) |
| **Radio** | **Settings** |
| ![Radio screen: a grid of local UK radio stations, with Heart 80s playing](docs/screenshots/radio.jpg) | ![Settings screen: the Night, Retro, Sport and Day skins, full screen, speed units, Wikipedia language and location](docs/screenshots/settings.jpg) |

## Download and run (Windows, nothing to install)

1. Download `sightseer-v….-windows.zip` from the
   [latest release](https://github.com/aavalos41/sightseer/releases/latest) and extract it anywhere.
2. Double-click **Start Sightseer.bat**. A browser tab opens with a QR code: scan it
   with your tablet or phone (on the same WiFi as the PC). If Windows asks about
   Node.js and the firewall, allow it on **private networks**. If SmartScreen says it
   protected your PC, choose *More info* → *Run anyway*.
3. In BeamNG, turn on OutGauge (see below) for speed, gear and fuel.
4. Optional, for live position about once a second: double-click
   **Install BeamNG mod.bat** once, then restart BeamNG.

Keep the Start Sightseer window open while you play; close it to stop. The zip
includes the official Node.js for Windows, so there's nothing else to install.

## What works right now

- **Live speed/gear/throttle/fuel** via BeamNG's built-in OutGauge UDP protocol.
  No mod needed — just a setting to flip on.
- **Explore**: where you are as tappable chips (town › district › region › country),
  each opening its Wikipedia summary, plus the Wikipedia articles within 10 km
  with distance and an arrow pointing where they are relative to the car.
  OpenStreetMap's Nominatim names the places and links them to Wikidata, which
  picks the article in your language (falling back to the local one). Under each
  article, geotagged, openly licensed photos from Wikimedia Commons near it, with
  their photographer and licence shown in the viewer; when Wikipedia has no photo
  of a place (or only a location map), the nearest Commons photo leads instead.
- **Local radio stations**, picked by country, via the free Radio Browser directory,
  sorted by popularity, playable right from the page.
- **Real-world location, automatic** from BeamNG.Earth (see "Location" below), with a
  manual override in Settings that takes coordinates in any common format.
- **Skins**: Night, Retro (amber 90s display), Sport and Day, picked in Settings and
  remembered per device. Link straight to a screen and skin with
  `http://<IP>:8080/#page=explore&skin=retro`.

## Full screen on a phone or tablet

- **Quick**: tap the ⛶ button in the top-right corner (or Settings → Go full screen).
  This works in Chrome on Android over plain `http://`. It lasts until you switch apps.
- **App-like, launched from the home screen, screen stays awake**: Chrome only
  installs web apps from "secure" sites, and a LAN `http://` address doesn't count.
  On the phone, open `chrome://flags/#unsafely-treat-insecure-origin-as-secure`,
  add `http://<this-PC's-LAN-IP>:8080`, relaunch Chrome, then open the page and use
  ⋮ → Add to Home screen → Install. It then opens full screen in landscape. The same
  flag also lets the page keep the screen awake and, later, use the microphone.
- **iPhone/iPad**: Safari has no full-screen button for pages; use Share → Add to Home Screen.

## Location

Three sources, best first. The UI shows which one is in use.

1. **Live (about once a second)**: the small add-on mod in `beamng-mod/` reads
   BeamNG.Earth's own public modding API (`beamngEarth_api.pose()`) and sends
   lat/lon/heading over UDP to port `4445`. Install it with `npm run install-mod`,
   then restart BeamNG or press Ctrl+L to reload Lua. If Sightseer runs on a different PC, create
   `%LOCALAPPDATA%\BeamNG\BeamNG.drive\current\settings\sightseer.json`
   with `{ "host": "<Sightseer PC's IP>", "port": 4445 }`.
2. **Zero install (about once a minute)**: BeamNG.Earth already saves the car's
   position to `settings\beamngEarth_lastpos.json` every 60 s once it has moved 100 m,
   and instantly on teleport and on exit. The server watches that file, so
   location works even without the add-on, as long as Sightseer runs on the
   same PC as the game.
3. **Manual**: paste anything like `8.924, -78.401`, `8.924 N 78.401 W`,
   `8°55'26"N 78°24'04"W`, or a Google Maps / OpenStreetMap link. The next
   automatic update replaces it.

The "where am I" lookup only re-runs after you've moved 500 m (and only re-resolves
a level's article when its name changes), nearby articles after 2 km, and radio
when the country changes. Nominatim calls are queued at one per second, its
usage-policy limit.

## Running from source

Needs [Node.js](https://nodejs.org/) 20 or newer.

```bash
npm install
npm start
```

It prints the address for your tablet, with a QR code to scan with the tablet's
camera. The same QR code is under Settings → "Open on a tablet or phone" when you
open `http://localhost:8080` on the PC. Both devices need to be on the same WiFi.

If the tablet can't load the page, Windows Firewall is almost certainly blocking
it: when Windows asks on first run, allow Node.js on **private networks** (or allow
it later under Windows Defender Firewall → Allow an app). If the PC has several
network adapters, the server lists the other addresses too.

## Turning telemetry on in BeamNG

Options → Other → Protocols → enable **OutGauge UDP protocol**, and set its
port to match `OUTGAUGE_PORT` below (default 4444).

## Config

Environment variables (optional):

- `PORT` — HTTP port for the web UI (default `8080`)
- `OUTGAUGE_PORT` — must match the port set in BeamNG's OutGauge settings (default `4444`)
- `POSITION_PORT` — UDP port the add-on sends live position to (default `4445`)
- `BEAMNG_EARTH_LASTPOS` — path to BeamNG.Earth's `beamngEarth_lastpos.json`, if not in the default place
- `DONATE_URL` — the "Support development" link under Settings → About (default: the Ko-fi page; set it empty to hide the link)

## Where things live

- `server.js` — UDP listeners, WebSocket broadcast, and the HTTP APIs
  (`/api/location`, `/api/place`, `/api/wiki/summary`, `/api/wiki/around`, `/api/commons/near`, `/api/radio`)
- `public/` — the head-unit UI (plain HTML/CSS/JS, no build step). Skins are CSS
  variables under `[data-skin="…"]` at the top of `style.css`; add one there and to
  `SKINS` in `app.js`. `coords.js` is the manual-entry parser.
- `beamng-mod/sightseer/` — the in-game add-on that sends live position (installed by `npm run install-mod`)
- `scripts/build-release.mjs` — `npm run build:release` makes the no-setup Windows zip in `dist/`:
  the app, its dependencies, the official Node.js (checked against nodejs.org's SHA-256)
  and the two launchers. Bump `version` in `package.json` first, then attach the zip to a
  GitHub release tagged `v<version>`.

## Roadmap

- **Ask about this place, by voice.** A mic button on Explore: dictate any question
  ("why is this town called that?", "what's the road ahead like?"), sent to Claude
  together with the current place, region, country and the Wikipedia summary, and
  the answer shown (or read aloud). Needs: the Anthropic API key held by the server
  (never in the page), a small `/api/ask` endpoint, and the page treated as secure
  for the phone's microphone (see the Chrome flag under "Full screen"). Speech-to-text
  can be the browser's own on Android Chrome; read-aloud via `speechSynthesis`.
- **Mini map.** A small map with the car as an arrow (position and heading) and the
  "around you" articles as pins; tap a pin to open it. Works with either location
  source: it glides with the 1 Hz live feed, and simply jumps once a minute with the
  saved-position file. Leaflet with OpenStreetMap tiles is the simplest route (their
  tile policy is fine for one personal client, with the attribution shown); a
  dark/amber tile style per skin would keep it on-theme.
- **BeamNG.Earth's own places** (`api.places()`, Overture data the app already has
  on disk, up to 25 km) as a second "around you" source for areas Wikipedia barely
  covers. Needs the add-on to take requests, not only send position.
- Swap the plain `<audio>` element for something with retry/backoff, since
  internet radio streams drop occasionally.

## Support

Sightseer is free and always will be. If it adds something to your drives and
you'd like to say thanks, you can [buy me a coffee on Ko-fi](https://ko-fi.com/funwithalf).
It's entirely optional, and bug reports and ideas in the issues help just as much.

## Licence, data and credits

The code is under the [MIT licence](LICENSE), © 2026 Alfredo Avalos.

The content it shows comes from open sources, each under its own terms:

- **Place names**: © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright),
  under the Open Database Licence (ODbL), looked up with Nominatim. The app follows
  [Nominatim's usage policy](https://operations.osmfoundation.org/policies/nominatim/):
  at most one request per second, with results cached.
- **Articles**: text from Wikipedia under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/),
  each linked to its source page. Wikidata (CC0) picks the right article.
- **Photos**: from Wikimedia Commons, with each photo's author and licence shown in the viewer.
- **Radio**: the station list comes from [Radio Browser](https://www.radio-browser.info/).
  The streams come straight from each broadcaster and remain theirs.

Every request to these services identifies the app and links back to this
repository, as their API policies ask.

This is an unofficial fan project. It is not affiliated with or endorsed by
BeamNG GmbH, the makers of BeamNG.drive, or by the BeamNG.Earth mod or its authors.
BeamNG and BeamNG.drive are trademarks of their owners. Place information is
community-edited and may be incomplete or wrong.
