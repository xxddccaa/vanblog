import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'fs';
import os from 'os';
import path from 'path';
import { compressImgToWebp } from './webp';

const writeStub = (dir: string, name: string, body: string) => {
  const file = path.join(dir, name);
  writeFileSync(file, `#!/bin/sh\n${body}\n`);
  chmodSync(file, 0o755);
  return file;
};

const isAlive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

describe('compressImgToWebp', () => {
  let root: string;
  let tmpRoot: string;
  let stubs: string;
  let copyStub: string;

  beforeAll(() => {
    root = mkdtempSync(path.join(os.tmpdir(), 'vanblog-webp-spec-'));
    stubs = path.join(root, 'bin');
    tmpRoot = path.join(root, 'tmp');
    mkdirSync(stubs);
    mkdirSync(tmpRoot);
    copyStub = writeStub(
      stubs,
      'cwebp-copy',
      [
        'prev=""; input=""; output=""',
        'for arg in "$@"; do',
        '  if [ "$prev" = "-o" ]; then output="$arg"; fi',
        '  if [ "$arg" = "-o" ]; then input="$prev"; fi',
        '  prev="$arg"',
        'done',
        'printf "ARGS:%s\\n" "$*" > "$output"',
        'cat "$input" >> "$output"',
      ].join('\n'),
    );
  });

  afterAll(() => {
    rmSync(root, { recursive: true, force: true });
  });

  afterEach(() => {
    // Every invocation must clean up its scratch directory regardless of outcome.
    expect(readdirSync(tmpRoot)).toEqual([]);
  });

  it('invokes cwebp asynchronously without a shell and cleans up temp files', async () => {
    const result = await compressImgToWebp(Buffer.from('image-data'), {
      binary: copyStub,
      tmpRoot,
    });

    const [argsLine, ...rest] = result.toString('utf8').split('\n');
    expect(rest.join('\n')).toBe('image-data');
    const args = argsLine.replace(/^ARGS:/u, '').split(' ');
    expect(args.slice(0, 4)).toEqual(['-q', '80', '-metadata', 'none']);
    expect(args[4]).toMatch(/vanblog-webp-[^/]+\/input$/u);
    expect(args[5]).toBe('-o');
    expect(args[6]).toMatch(/vanblog-webp-[^/]+\/output\.webp$/u);
  });

  it('rejects with stderr and cleans up the temp directory when cwebp fails', async () => {
    const failing = writeStub(stubs, 'cwebp-fail', 'echo "conversion failed" >&2\nexit 1');

    await expect(
      compressImgToWebp(Buffer.from('image-data'), { binary: failing, tmpRoot }),
    ).rejects.toThrow('conversion failed');
  });

  it('rejects and cleans up when cwebp binary is missing', async () => {
    await expect(
      compressImgToWebp(Buffer.from('image-data'), {
        binary: path.join(stubs, 'missing-cwebp'),
        tmpRoot,
      }),
    ).rejects.toThrow('cwebp is not installed');
  });

  it('kills a hanging cwebp process on timeout and cleans up the temp directory', async () => {
    const pidFile = path.join(root, 'slow.pid');
    const slow = writeStub(stubs, 'cwebp-slow', `echo $$ > "${pidFile}"\nexec sleep 30`);
    const started = Date.now();

    await expect(
      compressImgToWebp(Buffer.from('image-data'), {
        binary: slow,
        tmpRoot,
        timeoutMs: 300,
      }),
    ).rejects.toThrow('cwebp timed out after 300 ms');

    expect(Date.now() - started).toBeLessThan(5_000);
    const pid = Number(readFileSync(pidFile, 'utf8'));
    expect(pid).toBeGreaterThan(0);
    expect(isAlive(pid)).toBe(false);
  });

  it('does not block the event loop while compressing', async () => {
    const sleeper = writeStub(stubs, 'cwebp-sleep', `sleep 0.25\n"${copyStub}" "$@"`);
    let ticks = 0;
    const interval = setInterval(() => {
      ticks += 1;
    }, 20);
    try {
      await compressImgToWebp(Buffer.from('image-data'), {
        binary: sleeper,
        tmpRoot,
      });
    } finally {
      clearInterval(interval);
    }
    expect(ticks).toBeGreaterThanOrEqual(4);
  });
});
