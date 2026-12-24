import { spawn } from 'child_process';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const jobs = [
  { name: 'server', cwd: path.join(root, 'server') },
  { name: 'client', cwd: path.join(root, 'client') },
];
const procs = jobs.map((j) => {
  const p = spawn('cmd.exe', ['/c', 'npm', 'run', 'dev'], { cwd: j.cwd, stdio: 'inherit' });
  p.on('exit', (code) => { if (code) console.error(`[${j.name}] exited ${code}`); });
  return p;
});
const stop = () => procs.forEach((p) => p.kill());
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
