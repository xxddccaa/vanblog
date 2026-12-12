import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '..');
const guardScript = path.join(repoRoot, 'scripts/native-dev-guard.mjs');

const runGit = (cwd, args) =>
  execFileSync('git', ['-C', cwd, ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });

const runGuard = (args, env) =>
  execFileSync('node', [guardScript, ...args], {
    env: { ...process.env, ...env },
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });

test('native-dev-guard preserves pre-existing uncommitted next-env.d.ts edits across snapshot, watch, and restore', async () => {
  const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), 'vanblog-guard-test-'));
  const fakeRepo = path.join(tmpBase, 'repo');
  const guardDir = path.join(tmpBase, 'guard-state');
  const targetRel = path.join('packages', 'website', 'next-env.d.ts');
  const targetAbs = path.join(fakeRepo, targetRel);

  try {
    fs.mkdirSync(path.dirname(targetAbs), { recursive: true });
    fs.writeFileSync(targetAbs, '/// <reference types="next" />\n// HEAD baseline\n', 'utf8');

    runGit(fakeRepo, ['init']);
    runGit(fakeRepo, ['config', 'user.name', 'Test User']);
    runGit(fakeRepo, ['config', 'user.email', 'test@example.com']);
    runGit(fakeRepo, ['add', targetRel]);
    runGit(fakeRepo, ['commit', '-m', 'init']);

    // Simulate pre-existing uncommitted local developer edit before dev startup.
    const uncommittedContent = '/// <reference types="next" />\n// local developer customization\n';
    fs.writeFileSync(targetAbs, uncommittedContent, 'utf8');

    const env = { ROOT_DIR: fakeRepo, NATIVE_DEV_GUARD_DIR: guardDir };
    runGuard(['--snapshot', fakeRepo], env);

    // Simulate next dev rewriting next-env.d.ts while guard --watch runs.
    fs.writeFileSync(targetAbs, '// overwritten by next dev\n', 'utf8');
    const watcher = spawn('node', [guardScript, '--watch'], {
      env: { ...process.env, ...env },
      stdio: 'ignore',
    });

    try {
      const deadline = Date.now() + 3000;
      while (fs.readFileSync(targetAbs, 'utf8') !== uncommittedContent && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 50));
      }
      assert.equal(fs.readFileSync(targetAbs, 'utf8'), uncommittedContent);
    } finally {
      watcher.kill('SIGTERM');
      await new Promise((r) => watcher.once('exit', r));
    }

    // Overwrite again and verify --restore also restores the uncommitted developer edit, not HEAD.
    fs.writeFileSync(targetAbs, '// overwritten before shutdown\n', 'utf8');
    runGuard(['--restore'], env);
    assert.equal(fs.readFileSync(targetAbs, 'utf8'), uncommittedContent);
  } finally {
    fs.rmSync(tmpBase, { recursive: true, force: true });
  }
});
