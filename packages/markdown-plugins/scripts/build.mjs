import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const packageRoot = path.resolve(__dirname, '..');
const require = createRequire(import.meta.url);
const ts = require('typescript');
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

function embedRunnerInsertPreludeSource() {
  const esmPath = path.join(packageRoot, 'dist', 'esm', 'htmlSandbox.js');
  const cjsPath = path.join(packageRoot, 'dist', 'cjs', 'htmlSandbox.js');
  const esmCode = readFileSync(esmPath, 'utf8');
  const sourceFile = ts.createSourceFile(esmPath, esmCode, ts.ScriptTarget.ES2022, true);
  let fnText = '';
  for (const statement of sourceFile.statements) {
    if (
      ts.isFunctionDeclaration(statement) &&
      statement.name?.text === 'insertSandboxPreludeMarkup'
    ) {
      fnText = statement.getText(sourceFile);
      break;
    }
  }
  if (!fnText) {
    throw new Error('Could not locate insertSandboxPreludeMarkup in dist/esm/htmlSandbox.js');
  }
  if (fnText.toLowerCase().includes('</script')) {
    throw new Error('insertSandboxPreludeMarkup must not contain a literal </script sequence');
  }
  const placeholder = 'const RUNNER_INSERT_PRELUDE_SOURCE = null;';
  const replacement = `const RUNNER_INSERT_PRELUDE_SOURCE = ${JSON.stringify(fnText)};`;
  for (const targetPath of [esmPath, cjsPath]) {
    const code = readFileSync(targetPath, 'utf8');
    if (!code.includes(placeholder)) {
      throw new Error(`Missing RUNNER_INSERT_PRELUDE_SOURCE placeholder in ${targetPath}`);
    }
    writeFileSync(targetPath, code.replace(placeholder, () => replacement));
  }
}

if (checkOnly) {
  runTsc(['-p', 'tsconfig.esm.json', '--noEmit']);
  process.exit(0);
}

rmSync(path.join(packageRoot, 'dist'), { recursive: true, force: true });

runTsc(['-p', 'tsconfig.esm.json']);
runTsc(['-p', 'tsconfig.cjs.json']);
embedRunnerInsertPreludeSource();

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
