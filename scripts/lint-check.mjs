#!/usr/bin/env node

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, '..');

const TARGET_PATHS = [
  'packages/server/src',
  'packages/admin/src',
  'packages/website/app',
  'packages/website/api',
  'packages/website/components',
  'packages/website/page-components',
  'packages/website/page-modules',
  'packages/website/proxy.ts',
  'packages/website/utils',
  'packages/style-engine/src',
  'packages/markdown-plugins/src',
  'packages/mcp/src',
  'packages/mcp/bin',
  'packages/cli',
  'scripts',
];

const HIGH_SIGNAL_RULES = {
  'no-compare-neg-zero': 'error',
  'no-const-assign': 'error',
  'no-debugger': 'error',
  'no-dupe-args': 'error',
  'no-dupe-else-if': 'error',
  'no-dupe-keys': 'error',
  'no-duplicate-case': 'error',
  'no-import-assign': 'error',
  'no-loss-of-precision': 'error',
  'no-self-assign': 'error',
  'no-setter-return': 'error',
  'no-sparse-arrays': 'error',
  'no-unreachable': 'error',
  'no-unsafe-finally': 'error',
  'no-unsafe-negation': 'error',
  'use-isnan': 'error',
  'valid-typeof': 'error',
};

const missingTargets = TARGET_PATHS.filter((rel) => !fs.existsSync(path.join(repoRoot, rel)));
if (missingTargets.length > 0) {
  console.error(`[lint-check] missing lint target(s): ${missingTargets.join(', ')}`);
  process.exit(1);
}
const existingTargets = TARGET_PATHS;

const eslintBin = path.join(repoRoot, 'node_modules/.bin/eslint');
const parserPath = path.join(repoRoot, 'node_modules/@typescript-eslint/parser/dist/index.js');

const args = [
  '--no-eslintrc',
  '--no-inline-config',
  '--parser',
  parserPath,
  '--parser-options',
  'ecmaVersion:latest,sourceType:module,ecmaFeatures:{jsx:true}',
  '--ext',
  '.js,.jsx,.mjs,.cjs,.ts,.tsx',
  '--ignore-pattern',
  '**/dist/**',
  '--ignore-pattern',
  '**/.next/**',
  '--ignore-pattern',
  '**/.umi/**',
  '--ignore-pattern',
  '**/.umi-production/**',
  '--ignore-pattern',
  '**/node_modules/**',
  '--max-warnings',
  '0',
];

for (const [rule, level] of Object.entries(HIGH_SIGNAL_RULES)) {
  args.push('--rule', `${rule}: ${level}`);
}

args.push(...existingTargets);

try {
  execFileSync(eslintBin, args, {
    cwd: repoRoot,
    stdio: 'inherit',
  });
  console.log(`[lint-check] passed across ${existingTargets.length} targets`);
} catch (error) {
  process.exit(error?.status || 1);
}
