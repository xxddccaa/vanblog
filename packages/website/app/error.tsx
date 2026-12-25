'use client';

import React, { useEffect } from 'react';
import Link from 'next/link';

interface RouteErrorProps {
  error: Error & { digest?: string };
  reset: () => void;
}

export default function ErrorPage({ error, reset }: RouteErrorProps) {
  useEffect(() => {
    console.error('[website] route error boundary caught:', error);
  }, [error]);

  return (
    <main className="flex min-h-[60vh] items-center justify-center px-4 py-16">
      <div
        role="alert"
        className="w-full max-w-md rounded-vb-md border border-vb-border bg-vb-surface p-8 text-center shadow-vb-card"
      >
        <h1 className="text-xl font-semibold text-vb-ink">页面加载遇到了一点问题</h1>
        <p className="mt-3 text-sm leading-relaxed text-vb-ink-secondary">
          服务可能正在短暂重启或网络出现波动，请稍后点击重试。
        </p>
        {error?.digest ? (
          <p className="mt-2 font-mono text-xs text-vb-ink-muted">错误编号：{error.digest}</p>
        ) : null}
        <div className="mt-6 flex items-center justify-center gap-3">
          <button
            type="button"
            onClick={() => reset()}
            className="rounded-vb-sm bg-vb-accent px-4 py-2 text-sm font-medium text-vb-accent-ink transition-colors hover:bg-vb-accent-hover"
          >
            重试
          </button>
          <Link
            href="/"
            className="rounded-vb-sm border border-vb-border bg-vb-surface px-4 py-2 text-sm font-medium text-vb-ink-secondary transition-colors hover:border-vb-border-strong hover:text-vb-ink"
          >
            返回主页
          </Link>
        </div>
      </div>
    </main>
  );
}
