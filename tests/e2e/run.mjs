// Runs the browser tests side by side; they use separate servers and ports.
import { spawn } from 'node:child_process';
const run = (file) => new Promise((done) => {
  let out = '';
  const p = spawn('node', [`tests/e2e/${file}`]);
  p.stdout.on('data', (d) => { out += d; });
  p.stderr.on('data', (d) => { out += d; });
  p.on('exit', (code) => { console.log(`== ${file}\n${out}`); done(code); });
});
process.exit((await Promise.all(['smoke.mjs', 'lan.mjs', 'table.mjs', 'moxfield.mjs'].map(run))).some(Boolean) ? 1 : 0);
