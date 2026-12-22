// Junta cada teste com os módulos do app (como o app é montado) e roda com o node:test.
import { build } from 'esbuild';
import { readdirSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const pasta = fileURLToPath(new URL('.', import.meta.url));
const saida = join(pasta, '.saida');
rmSync(saida, { recursive: true, force: true });
const testes = readdirSync(pasta).filter((f) => f.endsWith('.test.mjs')).map((f) => join(pasta, f));
await build({
  entryPoints: testes,
  outdir: saida,
  outExtension: { '.js': '.mjs' },
  bundle: true,
  platform: 'node',
  format: 'esm',
  mainFields: ['module', 'main'],
  external: ['node:*'],
  inject: [join(pasta, 'ambiente.mjs')],
  alias: { 'llama-cpp-capacitor': join(pasta, 'llama-falso.mjs') },
  logLevel: 'error',
});
const saidas = readdirSync(saida).filter((f) => f.endsWith('.test.mjs')).map((f) => join(saida, f));
const r = spawnSync(process.execPath, ['--test', ...saidas], { stdio: 'inherit' });
process.exit(r.status ?? 1);
