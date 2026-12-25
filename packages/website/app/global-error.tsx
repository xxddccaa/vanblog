'use client';

import React, { useEffect } from 'react';

interface GlobalErrorProps {
  error: Error & { digest?: string };
  reset: () => void;
}

// Root layout styles may be unavailable when global-error catches a root failure, so keep layout self-contained.
export default function GlobalError({ error, reset }: GlobalErrorProps) {
  useEffect(() => {
    console.error('[website] global error boundary caught:', error);
  }, [error]);

  return (
    <html lang="zh-Hans">
      <body
        style={{
          margin: 0,
          minHeight: '100vh',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: '24px 16px',
          backgroundColor: '#f8fafc',
          color: '#0f172a',
          fontFamily:
            'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
        }}
      >
        <main
          role="alert"
          style={{
            width: '100%',
            maxWidth: '420px',
            borderRadius: '12px',
            border: '1px solid #e2e8f0',
            backgroundColor: '#ffffff',
            padding: '32px',
            textAlign: 'center',
            boxShadow: '0 4px 16px rgba(15, 23, 42, 0.06)',
          }}
        >
          <h1 style={{ margin: 0, fontSize: '20px', fontWeight: 600 }}>站点暂时无法加载</h1>
          <p
            style={{
              margin: '12px 0 0',
              fontSize: '14px',
              lineHeight: 1.6,
              color: '#475569',
            }}
          >
            后端服务可能出现瞬断或页面渲染异常，请稍后重试。
          </p>
          {error?.digest ? (
            <p
              style={{
                margin: '8px 0 0',
                fontSize: '12px',
                color: '#64748b',
                fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
              }}
            >
              错误编号：{error.digest}
            </p>
          ) : null}
          <div
            style={{
              marginTop: '24px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '12px',
            }}
          >
            <button
              type="button"
              onClick={() => reset()}
              style={{
                cursor: 'pointer',
                borderRadius: '8px',
                border: 'none',
                backgroundColor: '#2563eb',
                color: '#ffffff',
                padding: '8px 18px',
                fontSize: '14px',
                fontWeight: 500,
              }}
            >
              重试
            </button>
            <a
              href="/"
              style={{
                borderRadius: '8px',
                border: '1px solid #cbd5e1',
                backgroundColor: '#ffffff',
                color: '#334155',
                padding: '8px 16px',
                fontSize: '14px',
                fontWeight: 500,
                textDecoration: 'none',
              }}
            >
              返回主页
            </a>
          </div>
        </main>
      </body>
    </html>
  );
}
