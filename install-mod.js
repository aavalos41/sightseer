// Copies the live-position add-on (beamng-mod/sightseer) into BeamNG's unpacked mods folder.
// Override the target with BEAMNG_USER_DIR (the folder that holds "current", e.g. ...\AppData\Local\BeamNG\BeamNG.drive).
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const userDir = process.env.BEAMNG_USER_DIR
  || (process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'BeamNG', 'BeamNG.drive'));

if (!userDir || !fs.existsSync(path.join(userDir, 'current'))) {
  console.error(`Couldn't find BeamNG's user folder (looked in ${userDir}). Set BEAMNG_USER_DIR and retry.`);
  process.exit(1);
}

const src = path.join(__dirname, 'beamng-mod', 'sightseer');
const dest = path.join(userDir, 'current', 'mods', 'unpacked', 'sightseer');

// the same add-on under its earlier name: remove it, or both would send positions
const old = path.join(userDir, 'current', 'mods', 'unpacked', 'beamng_companion');
if (fs.existsSync(path.join(old, 'lua', 'ge', 'extensions', 'beamngCompanion.lua'))) {
  fs.rmSync(old, { recursive: true, force: true });
  console.log(`Removed the earlier version of the add-on (${old}).`);
}
fs.mkdirSync(path.dirname(dest), { recursive: true });
fs.cpSync(src, dest, { recursive: true, force: true });
console.log(`Installed the Sightseer add-on to:\n  ${dest}\nRestart BeamNG (or reload Lua with Ctrl+L) for it to load.`);
