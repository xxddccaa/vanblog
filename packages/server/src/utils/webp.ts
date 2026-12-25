import { spawn } from 'child_process';
import { promises as fs } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

export const DEFAULT_WEBP_QUALITY = 80;
export const DEFAULT_WEBP_TIMEOUT_MS = 20_000;

const KILL_GRACE_MS = 1_000;
const STDERR_MAX_LENGTH = 4_096;

export interface CompressWebpOptions {
  quality?: number;
  timeoutMs?: number;
  binary?: string;
  tmpRoot?: string;
}

function runCwebp(binary: string, args: string[], timeoutMs: number): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    let settled = false;
    let timedOut = false;
    let stderr = '';
    let killTimer: NodeJS.Timeout | undefined;
    let graceTimer: NodeJS.Timeout | undefined;

    const finish = (error?: Error) => {
      if (settled) {
        return;
      }
      settled = true;
      if (killTimer) {
        clearTimeout(killTimer);
      }
      if (graceTimer) {
        clearTimeout(graceTimer);
      }
      if (error) {
        reject(error);
      } else {
        resolve();
      }
    };

    const child = spawn(binary, args, {
      stdio: ['ignore', 'ignore', 'pipe'],
      shell: false,
      windowsHide: true,
    });

    killTimer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGKILL');
      // Bound waiting in case the OS does not deliver close promptly after SIGKILL.
      graceTimer = setTimeout(
        () => finish(new Error(`cwebp timed out after ${timeoutMs} ms`)),
        KILL_GRACE_MS,
      );
      graceTimer.unref?.();
    }, timeoutMs);
    killTimer.unref?.();

    child.stderr?.on('data', (chunk: Buffer) => {
      if (stderr.length < STDERR_MAX_LENGTH) {
        stderr += chunk.toString('utf8');
      }
    });

    child.on('error', (error: NodeJS.ErrnoException) => {
      const message =
        error?.code === 'ENOENT'
          ? 'cwebp is not installed'
          : `cwebp failed to start: ${error?.message || error}`;
      finish(new Error(message));
    });

    child.on('close', (code, signal) => {
      if (timedOut) {
        finish(new Error(`cwebp timed out after ${timeoutMs} ms`));
        return;
      }
      if (code === 0) {
        finish();
        return;
      }
      const trimmedStderr = stderr.trim();
      finish(
        new Error(
          trimmedStderr || `cwebp compression failed (${code ?? signal ?? 'unknown'})`,
        ),
      );
    });
  });
}

export const compressImgToWebp = async (
  srcImage: Buffer,
  options: CompressWebpOptions = {},
): Promise<Buffer> => {
  const quality = Math.min(100, Math.max(0, Math.round(options.quality ?? DEFAULT_WEBP_QUALITY)));
  const timeoutMs = Math.max(1, Math.trunc(options.timeoutMs ?? DEFAULT_WEBP_TIMEOUT_MS));
  const workDir = await fs.mkdtemp(join(options.tmpRoot || tmpdir(), 'vanblog-webp-'));
  const srcPath = join(workDir, 'input');
  const outPath = join(workDir, 'output.webp');

  try {
    await fs.writeFile(srcPath, srcImage, { mode: 0o600 });
    await runCwebp(
      options.binary || 'cwebp',
      ['-q', String(quality), '-metadata', 'none', srcPath, '-o', outPath],
      timeoutMs,
    );
    return await fs.readFile(outPath);
  } finally {
    await fs.rm(workDir, { recursive: true, force: true }).catch(() => undefined);
  }
};
