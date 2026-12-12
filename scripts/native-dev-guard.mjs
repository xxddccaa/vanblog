#!/usr/bin/env node
// Keeps the repository working tree clean while `next dev` runs.
//
// `next dev` rewrites packages/website/next-env.d.ts on compile and, when it
// detects an AI coding agent environment, writes AGENTS.md / CLAUDE.md inside
// packages/website. This guard snapshots pristine files before startup and
// restores or removes generated entries when changes appear.
//
// Usage:
//   native-dev-guard.mjs --snapshot <repo>
//   native-dev-guard.mjs --watch
//   native-dev-guard.mjs --restore
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const TRACKED_FILES = ['packages/website/next-env.d.ts'];
const GENERATED_FILES = ['packages/website/AGENTS.md', 'packages/website/CLAUDE.md'];
const NEXT_AGENTS_MARKER = '<!-- BEGIN:nextjs-agent-rules -->';
const NEXT_CLAUDE_TEMPLATE = '@AGENTS.md\n';

const stateDir = process.env.NATIVE_DEV_GUARD_DIR;
const repo = process.env.ROOT_DIR;
const log = (message) => console.log(`[native-dev-guard] ${message}`);

if (!stateDir || !repo) {
  console.error('[native-dev-guard] NATIVE_DEV_GUARD_DIR and ROOT_DIR must be set');
  process.exit(2);
}

const snapshotPath = path.join(stateDir, 'snapshot.json');
const abs = (rel) => path.join(repo, rel);

const readOrNull = (file) => {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return null;
  }
};

const headContent = (rel) => {
  try {
    return execFileSync('git', ['-C', repo, 'show', `HEAD:${rel}`], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
  } catch {
    return null;
  }
};

const isGeneratedTemplate = (rel, content) => {
  if (content === null) {
    return false;
  }
  if (rel.endsWith('AGENTS.md')) {
    return content.includes(NEXT_AGENTS_MARKER);
  }
  return content === NEXT_CLAUDE_TEMPLATE;
};

const writeAtomic = (file, content) => {
  const tmp = `${file}.native-guard.${process.pid}`;
  const mode = fs.statSync(file, { throwIfNoEntry: false })?.mode ?? 0o644;
  fs.writeFileSync(tmp, content, { mode });
  fs.renameSync(tmp, file);
};

const snapshot = () => {
  fs.rmSync(stateDir, { recursive: true, force: true });
  fs.mkdirSync(stateDir, { recursive: true });

  const record = { tracked: {}, generated: {} };

  for (const rel of TRACKED_FILES) {
    const fromHead = headContent(rel);
    const onDisk = readOrNull(abs(rel));
    record.tracked[rel] = { content: fromHead ?? onDisk, existed: onDisk !== null };
  }

  for (const rel of GENERATED_FILES) {
    const onDisk = readOrNull(abs(rel));
    record.generated[rel] = { content: onDisk, existed: onDisk !== null };
  }

  fs.writeFileSync(snapshotPath, JSON.stringify(record, null, 2));
  log(`snapshot written to ${snapshotPath}`);
};

const repairTracked = (rel, entry) => {
  if (!entry || entry.content === null) {
    return false;
  }
  const current = readOrNull(abs(rel));
  if (current === entry.content) {
    return false;
  }
  for (let attempt = 0; attempt < 3; attempt += 1) {
    writeAtomic(abs(rel), entry.content);
    if (readOrNull(abs(rel)) === entry.content) {
      log(`restored ${rel}`);
      return true;
    }
  }
  log(`WARN: ${rel} keeps changing; another writer may be active`);
  return true;
};

const repairGenerated = (rel, entry) => {
  if (!entry) {
    return false;
  }
  const current = readOrNull(abs(rel));
  if (current === entry.content) {
    return false;
  }
  if (!entry.existed) {
    if (current === null) {
      return false;
    }
    if (isGeneratedTemplate(rel, current)) {
      fs.rmSync(abs(rel), { force: true });
      log(`removed generated ${rel}`);
      return true;
    }
    return false;
  }
  fs.writeFileSync(abs(rel), entry.content);
  log(`restored ${rel} to its pre-start content`);
  return true;
};

const loadSnapshot = () => {
  const raw = readOrNull(snapshotPath);
  if (raw === null) {
    return null;
  }
  try {
    return JSON.parse(raw);
  } catch (error) {
    log(`WARN: invalid snapshot at ${snapshotPath}: ${error.message}`);
    return null;
  }
};

const restoreAll = (record) => {
  for (const [rel, entry] of Object.entries(record.tracked || {})) {
    repairTracked(rel, entry);
  }
  for (const [rel, entry] of Object.entries(record.generated || {})) {
    repairGenerated(rel, entry);
  }
};

const [mode, argRepo] = process.argv.slice(2);
if (mode === '--snapshot') {
  if (argRepo && path.resolve(argRepo) !== path.resolve(repo)) {
    console.error(`[native-dev-guard] snapshot repo ${argRepo} does not match ROOT_DIR ${repo}`);
    process.exit(2);
  }
  snapshot();
} else if (mode === '--restore') {
  const record = loadSnapshot();
  if (record) {
    restoreAll(record);
  }
} else if (mode === '--watch') {
  const record = loadSnapshot();
  if (!record) {
    console.error(`[native-dev-guard] missing snapshot at ${snapshotPath}`);
    process.exit(1);
  }
  restoreAll(record);
  const timer = setInterval(() => {
    try {
      restoreAll(record);
    } catch (error) {
      log(`watch restore failed: ${error?.message || error}`);
    }
  }, 200);
  const shutdown = () => {
    clearInterval(timer);
    restoreAll(record);
    process.exit(0);
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
} else {
  console.error('Usage: native-dev-guard.mjs <--snapshot <repo>|--watch|--restore>');
  process.exit(2);
}
