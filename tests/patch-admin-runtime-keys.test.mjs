import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

import { patchAdminRuntimeKeys } from '../scripts/patch-admin-runtime-keys.mjs';

test('patchAdminRuntimeKeys patches both plugin.ts and dist bundle from any working directory', () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'vanblog-patch-runtime-'));
  try {
    const pluginDir = path.join(tempRoot, 'packages/admin/src/.umi-production/core');
    const distDir = path.join(tempRoot, 'packages/admin/dist');
    fs.mkdirSync(pluginDir, { recursive: true });
    fs.mkdirSync(distDir, { recursive: true });

    const pluginFile = path.join(pluginDir, 'plugin.ts');
    fs.writeFileSync(
      pluginFile,
      "export function getValidKeys() {\n  return ['patchRoutes','qiankun'];\n}\n",
    );

    const bundleFile = path.join(distDir, 'umi.abc123.js');
    fs.writeFileSync(
      bundleFile,
      'function getValidKeys(){return["patchRoutes","qiankun"]}var a=null;function b(){}',
    );

    const firstPass = patchAdminRuntimeKeys(tempRoot);
    assert.equal(firstPass.changed, true);

    const updatedPlugin = fs.readFileSync(pluginFile, 'utf8');
    assert.match(updatedPlugin, /'request','getInitialState','initialStateConfig'/);

    const updatedBundle = fs.readFileSync(bundleFile, 'utf8');
    assert.match(
      updatedBundle,
      /"qiankun","request","getInitialState","initialStateConfig"\]\}var a=null;function b\(\)/,
    );

    const secondPass = patchAdminRuntimeKeys(tempRoot);
    assert.equal(secondPass.changed, false);
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});

test('running patch-admin-runtime-keys.mjs from packages/admin resolves repo root cleanly', () => {
  const scriptPath = path.resolve('scripts/patch-admin-runtime-keys.mjs');
  const adminCwd = path.resolve('packages/admin');
  const stdout = execFileSync(process.execPath, [scriptPath], {
    cwd: adminCwd,
    encoding: 'utf8',
  });
  assert.match(stdout, /\[patch-admin-runtime-keys\]/);
});
