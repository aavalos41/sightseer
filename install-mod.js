// Copies the live-position add-on (beamng-mod/beamng_companion) into BeamNG's unpacked mods folder.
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

const src = path.join(__dirname, 'beamng-mod', 'beamng_companion');
const dest = path.join(userDir, 'current', 'mods', 'unpacked', 'beamng_companion');
fs.mkdirSync(path.dirname(dest), { recursive: true });
fs.cpSync(src, dest, { recursive: true, force: true });
console.log(`Installed the companion add-on to:\n  ${dest}\nRestart BeamNG (or reload Lua with Ctrl+L) for it to load.`);
