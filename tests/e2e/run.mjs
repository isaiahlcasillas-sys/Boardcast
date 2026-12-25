// Runs the browser tests side by side; they use separate servers and ports.
// Starts are spread out because they share Scryfall's limit of two lookups a second.
import { spawn } from 'node:child_process';
const run = async (file, i) => {
  await new Promise((r) => setTimeout(r, i * 3000));
  return new Promise((done) => {
    let out = '';
    const p = spawn('node', [`tests/e2e/${file}`]);
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { out += d; });
    p.on('exit', (code) => { console.log(`== ${file}\n${out}`); done(code); });
  });
};
process.exit((await Promise.all(['smoke.mjs', 'lan.mjs', 'table.mjs', 'moxfield.mjs', 'ipad-first.mjs'].map(run))).some(Boolean) ? 1 : 0);
