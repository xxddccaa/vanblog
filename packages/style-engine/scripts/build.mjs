import { spawnSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const packageRoot = path.resolve(__dirname, '..');
const require = createRequire(import.meta.url);
const tscBin = require.resolve('typescript/bin/tsc');

const checkOnly = process.argv.includes('--check');

function runTsc(args) {
  const result = spawnSync(process.execPath, [tscBin, ...args], {
    cwd: packageRoot,
    stdio: 'inherit',
  });
  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}

if (checkOnly) {
  runTsc(['-p', 'tsconfig.esm.json', '--noEmit']);
  process.exit(0);
}

rmSync(path.join(packageRoot, 'dist'), { recursive: true, force: true });

runTsc(['-p', 'tsconfig.esm.json']);
runTsc(['-p', 'tsconfig.cjs.json']);

mkdirSync(path.join(packageRoot, 'dist', 'esm'), { recursive: true });
mkdirSync(path.join(packageRoot, 'dist', 'cjs'), { recursive: true });

writeFileSync(
  path.join(packageRoot, 'dist', 'esm', 'package.json'),
  JSON.stringify({ type: 'module' }, null, 2) + '\n',
);
writeFileSync(
  path.join(packageRoot, 'dist', 'cjs', 'package.json'),
  JSON.stringify({ type: 'commonjs' }, null, 2) + '\n',
);
