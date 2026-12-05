// Builds the no-setup Windows download: dist/beamng-companion-v<version>-windows.zip
//
// The zip holds the app, its dependencies, a portable copy of the official Node.js
// (checked against nodejs.org's published SHA-256) and two double-click launchers,
// so players don't install anything. Run on Windows: `npm run build:release`.
// Set NODE_VERSION to bundle a different Node than the one running this script.
import { createHash } from 'crypto';
import { execFileSync, execSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PKG = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const NODE_VERSION = (process.env.NODE_VERSION || process.versions.node).replace(/^v/, '');
const NODE_DIST = `node-v${NODE_VERSION}-win-x64`;

const DIST = path.join(ROOT, 'dist');
const CACHE = path.join(DIST, 'cache'); // downloads only: nothing in here is run until its checksum matches
const NAME = 'beamng-companion';
const STAGE = path.join(DIST, 'stage', NAME);
const ZIP = path.join(DIST, `${NAME}-v${PKG.version}-windows.zip`);

// what goes in, besides node_modules (installed fresh) and node/ (downloaded)
const APP_FILES = ['server.js', 'install-mod.js', 'package.json', 'package-lock.json', 'LICENSE', 'README.md', 'public', 'beamng-mod'];

const crlf = (s) => s.replace(/\r?\n/g, '\r\n'); // .bat and .txt files for Notepad and cmd
const run = (cmd, args, opts = {}) => execFileSync(cmd, args, { stdio: 'inherit', ...opts });
// Windows' own bsdtar reads and writes zips (a Git Bash or MSYS tar earlier on PATH can't)
const TAR = path.join(process.env.SystemRoot || 'C:/Windows', 'System32', 'tar.exe');

async function download(url, file) {
  if (fs.existsSync(file)) return;
  console.log(`Downloading ${url}`);
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url} answered ${r.status}`);
  fs.writeFileSync(file, Buffer.from(await r.arrayBuffer()));
}

async function fetchNode() {
  fs.mkdirSync(CACHE, { recursive: true });
  const base = `https://nodejs.org/dist/v${NODE_VERSION}`;
  const zip = path.join(CACHE, `${NODE_DIST}.zip`);
  const sums = path.join(CACHE, `SHASUMS256-v${NODE_VERSION}.txt`);
  await download(`${base}/SHASUMS256.txt`, sums);
  await download(`${base}/${NODE_DIST}.zip`, zip);

  const want = fs.readFileSync(sums, 'utf8').split('\n').find((l) => l.trim().endsWith(`  ${NODE_DIST}.zip`))?.split(/\s+/)[0];
  const got = createHash('sha256').update(fs.readFileSync(zip)).digest('hex');
  if (!want || want !== got) {
    fs.rmSync(zip, { force: true });
    throw new Error(`Checksum mismatch for ${NODE_DIST}.zip (expected ${want}, got ${got}); deleted it, run again.`);
  }
  console.log(`Node ${NODE_VERSION} checksum OK`);
  return zip;
}

const START_BAT = `@echo off
title BeamNG companion
cd /d "%~dp0"
echo Starting the BeamNG companion. Keep this window open while you play; close it to stop.
echo.
"node\\node.exe" server.js --open
if errorlevel 1 pause
`;

const MOD_BAT = `@echo off
title BeamNG companion - install the in-game add-on
cd /d "%~dp0"
"node\\node.exe" install-mod.js
echo.
pause
`;

const START_HERE = `BeamNG companion ${PKG.version}
=========================

1. Double-click "Start Companion.bat".
   A browser tab opens with a QR code. Scan it with your tablet or phone
   (it must be on the same WiFi as this PC).
   If Windows asks about Node.js and the firewall, allow it on PRIVATE networks.
   If Windows says it protected your PC, click "More info" then "Run anyway".

2. In BeamNG: Options > Other > Protocols > turn on "OutGauge UDP protocol"
   (port 4444) for live speed, gear and fuel.

3. For live position (about once a second instead of once a minute),
   double-click "Install BeamNG mod.bat" once, then restart BeamNG.

Keep the "Start Companion" window open while you play. Close it to stop.

More help, source code and updates: ${PKG.homepage}
Licence: MIT (see LICENSE). Node.js is included under its own licence (node\\LICENSE).
Unofficial fan project, not affiliated with BeamNG GmbH or BeamNG.Earth.
`;

async function main() {
  if (process.platform !== 'win32') throw new Error('Build this on Windows: it uses Windows tar to unpack and zip.');
  const nodeZip = await fetchNode();

  fs.rmSync(path.join(DIST, 'stage'), { recursive: true, force: true });
  fs.mkdirSync(STAGE, { recursive: true });
  for (const f of APP_FILES) fs.cpSync(path.join(ROOT, f), path.join(STAGE, f), { recursive: true });

  console.log('Installing dependencies (production only)');
  execSync('npm ci --omit=dev --no-audit --no-fund', { cwd: STAGE, stdio: 'inherit' });

  // only node.exe and its licence from the Node zip (Windows' own tar reads zips)
  const unpack = path.join(DIST, 'stage', 'node-unpack');
  fs.mkdirSync(unpack, { recursive: true });
  run(TAR, ['-xf', nodeZip, '-C', unpack, `${NODE_DIST}/node.exe`, `${NODE_DIST}/LICENSE`]);
  fs.mkdirSync(path.join(STAGE, 'node'));
  fs.renameSync(path.join(unpack, NODE_DIST, 'node.exe'), path.join(STAGE, 'node', 'node.exe'));
  fs.renameSync(path.join(unpack, NODE_DIST, 'LICENSE'), path.join(STAGE, 'node', 'LICENSE'));
  fs.rmSync(unpack, { recursive: true, force: true });

  fs.writeFileSync(path.join(STAGE, 'Start Companion.bat'), crlf(START_BAT));
  fs.writeFileSync(path.join(STAGE, 'Install BeamNG mod.bat'), crlf(MOD_BAT));
  fs.writeFileSync(path.join(STAGE, 'START HERE.txt'), crlf(START_HERE));

  fs.rmSync(ZIP, { force: true });
  run(TAR, ['-a', '-c', '-f', ZIP, '-C', path.join(DIST, 'stage'), NAME]);
  const mb = (fs.statSync(ZIP).size / 1024 / 1024).toFixed(1);
  console.log(`\nBuilt ${path.relative(ROOT, ZIP)} (${mb} MB, Node ${NODE_VERSION})`);
}

main().catch((err) => { console.error(`\nBuild failed: ${err.message}`); process.exit(1); });
