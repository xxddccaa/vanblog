import { INestApplication, ShutdownSignal } from '@nestjs/common';

export const DEFAULT_SHUTDOWN_TIMEOUT_MS = 15_000;

export interface GracefulShutdownOptions {
  signals?: NodeJS.Signals[];
  timeoutMs?: number;
  processRef?: Pick<NodeJS.Process, 'on' | 'off' | 'exit'>;
  logger?: Pick<Console, 'log' | 'error'>;
}

function resolveShutdownTimeoutMs(override?: number): number {
  if (typeof override === 'number' && Number.isFinite(override) && override > 0) {
    return Math.trunc(override);
  }
  const rawEnv = process.env['VAN_BLOG_SHUTDOWN_TIMEOUT_MS'];
  if (rawEnv !== undefined && rawEnv !== '') {
    const parsed = Number(rawEnv);
    if (Number.isFinite(parsed) && parsed > 0) {
      return Math.trunc(parsed);
    }
  }
  return DEFAULT_SHUTDOWN_TIMEOUT_MS;
}

export function registerGracefulShutdown(
  app: Pick<INestApplication, 'enableShutdownHooks' | 'close'>,
  options: GracefulShutdownOptions = {},
): () => void {
  const signals = options.signals ?? ['SIGTERM', 'SIGINT'];
  const timeoutMs = resolveShutdownTimeoutMs(options.timeoutMs);
  const proc = options.processRef ?? process;
  const logger = options.logger ?? console;

  // Register Nest shutdown hooks for auxiliary termination signals while keeping
  // SIGTERM and SIGINT under the unified handler below so app.close() runs once
  // with a bounded force-exit timeout.
  const auxiliarySignals = [ShutdownSignal.SIGHUP, ShutdownSignal.SIGQUIT].filter(
    (signal) => !signals.includes(signal as NodeJS.Signals),
  );
  if (auxiliarySignals.length > 0) {
    app.enableShutdownHooks(auxiliarySignals);
  }

  let shuttingDown = false;
  const handlers = new Map<NodeJS.Signals, () => void>();

  const shutdown = (signal: NodeJS.Signals) => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    logger.log(`[vanblog] Received ${signal}, starting graceful shutdown`);

    const forceExitTimer = setTimeout(() => {
      logger.error(`[vanblog] Graceful shutdown timed out after ${timeoutMs}ms, forcing exit`);
      proc.exit(1);
    }, timeoutMs);
    forceExitTimer.unref?.();

    void app
      .close()
      .then(() => {
        clearTimeout(forceExitTimer);
        logger.log('[vanblog] Graceful shutdown completed');
        proc.exit(0);
      })
      .catch((error) => {
        clearTimeout(forceExitTimer);
        const detail = error instanceof Error ? error.stack || error.message : String(error);
        logger.error(`[vanblog] Graceful shutdown failed: ${detail}`);
        proc.exit(1);
      });
  };

  for (const signal of signals) {
    const handler = () => shutdown(signal);
    handlers.set(signal, handler);
    proc.on(signal, handler);
  }

  return () => {
    for (const [signal, handler] of handlers.entries()) {
      proc.off(signal, handler);
    }
    handlers.clear();
  };
}
