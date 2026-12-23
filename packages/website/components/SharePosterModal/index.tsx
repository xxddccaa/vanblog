'use client';

import React, { useContext, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import toast from 'react-hot-toast';
import {
  POSTER_TEMPLATES,
  renderSharePosterBlob,
  type SharePosterTemplateId,
} from './posterCanvas';
import { observePosterThemeChanges, readLivePosterTheme } from './posterTheme';
import { canEncodeQrText } from '../../utils/qrCode';
import { resolveAbsoluteUrl, resolveSiteOrigin } from '../../utils/seoMetadata';
import type { PosterModeOverride } from '../../utils/shareTheme';
import { useEffectiveStyleConfig } from '../../utils/styleContext';
import { ThemeContext } from '../../utils/themeContext';

export interface SharePosterModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  summary: string;
  category?: string;
  tags?: string[];
  author?: string;
  dateLabel?: string;
  siteName: string;
  baseUrl?: string;
  articlePath: string | number;
  articleId?: number;
  isHtmlWork?: boolean;
}

const MODE_OPTIONS: ReadonlyArray<{ id: PosterModeOverride; label: string }> = [
  { id: 'auto', label: '跟随' },
  { id: 'light', label: '浅色' },
  { id: 'dark', label: '深色' },
];

export function buildCanonicalShareUrl(
  articlePath: string | number,
  configuredBaseUrl?: string,
  fallbackArticleId?: number,
): string {
  const origin =
    resolveSiteOrigin(configuredBaseUrl) ||
    (typeof window !== 'undefined' ? window.location.origin : '');
  const relativePath = `/post/${encodeURIComponent(String(articlePath))}`;
  const fullUrl = resolveAbsoluteUrl(relativePath, origin) || relativePath;
  if (canEncodeQrText(fullUrl)) {
    return fullUrl;
  }
  if (
    typeof fallbackArticleId === 'number' &&
    Number.isSafeInteger(fallbackArticleId) &&
    fallbackArticleId > 0
  ) {
    const shortPath = `/post/${fallbackArticleId}`;
    const shortUrl = resolveAbsoluteUrl(shortPath, origin) || shortPath;
    if (canEncodeQrText(shortUrl)) {
      return shortUrl;
    }
  }
  return origin || '/';
}

export function canCopyPosterImage(): boolean {
  if (typeof window === 'undefined' || !window.isSecureContext) {
    return false;
  }
  return Boolean(
    typeof navigator !== 'undefined' &&
      navigator.clipboard &&
      typeof navigator.clipboard.write === 'function' &&
      typeof (window as any).ClipboardItem === 'function',
  );
}

export default function SharePosterModal(props: SharePosterModalProps) {
  const { theme } = useContext(ThemeContext);
  const effectiveStyleConfig = useEffectiveStyleConfig();
  const [templateId, setTemplateId] = useState<SharePosterTemplateId>('editorial-light');
  const [modeOverride, setModeOverride] = useState<PosterModeOverride>('auto');
  const [themeRevision, setThemeRevision] = useState<number>(0);
  const [posterBlob, setPosterBlob] = useState<Blob | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string>('');
  const [rendering, setRendering] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [copySupported, setCopySupported] = useState<boolean>(false);

  useEffect(() => {
    setCopySupported(canCopyPosterImage());
  }, []);

  useEffect(() => {
    if (!props.open) {
      return;
    }
    return observePosterThemeChanges(() => {
      setThemeRevision((prev) => prev + 1);
    });
  }, [props.open]);

  const activeMode = theme === 'light' ? 'light' : 'dark';

  const resolvedTheme = useMemo(
    () => readLivePosterTheme(effectiveStyleConfig, activeMode, modeOverride),
    // themeRevision triggers re-reading live CSS vars when document styles mutate in place.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [effectiveStyleConfig, activeMode, modeOverride, themeRevision],
  );

  const shareUrl = useMemo(
    () => buildCanonicalShareUrl(props.articlePath, props.baseUrl, props.articleId),
    [props.articlePath, props.baseUrl, props.articleId],
  );

  useEffect(() => {
    if (!props.open) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        props.onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [props.open, props.onClose]);

  useEffect(() => {
    if (!props.open) {
      return;
    }
    let cancelled = false;
    let generatedObjectUrl = '';
    setRendering(true);
    setErrorMsg('');

    renderSharePosterBlob({
      templateId,
      title: props.title,
      summary: props.summary,
      category: props.category,
      tags: props.tags,
      author: props.author,
      dateLabel: props.dateLabel,
      siteName: props.siteName || 'VanBlog',
      shareUrl,
      isHtmlWork: props.isHtmlWork,
      theme: resolvedTheme,
    })
      .then((blob) => {
        if (cancelled) {
          return;
        }
        generatedObjectUrl = URL.createObjectURL(blob);
        setPosterBlob(blob);
        setPreviewUrl(generatedObjectUrl);
        setRendering(false);
      })
      .catch(() => {
        if (cancelled) {
          return;
        }
        setErrorMsg('生成失败，请重试');
        setRendering(false);
      });

    return () => {
      cancelled = true;
      if (generatedObjectUrl) {
        URL.revokeObjectURL(generatedObjectUrl);
      }
    };
  }, [
    props.open,
    templateId,
    props.title,
    props.summary,
    props.category,
    props.tags,
    props.author,
    props.dateLabel,
    props.siteName,
    props.isHtmlWork,
    shareUrl,
    resolvedTheme,
  ]);

  if (!props.open || typeof document === 'undefined') {
    return null;
  }

  const handleDownload = () => {
    if (!posterBlob || !previewUrl) {
      return;
    }
    const link = document.createElement('a');
    link.href = previewUrl;
    const safeSlug = String(props.articlePath).replace(/[^a-zA-Z0-9_-]+/g, '-');
    const modeSuffix = modeOverride === 'auto' ? resolvedTheme.mode : modeOverride;
    link.download = `vanblog-share-${safeSlug}-${templateId}-${modeSuffix}.png`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    toast.success('已开始下载分享卡片');
  };

  const handleCopyImage = async () => {
    if (!posterBlob || !canCopyPosterImage()) {
      toast.error('当前环境不支持直接复制图片，请点击下载 PNG');
      return;
    }
    try {
      const ClipboardItemCtor = (window as any).ClipboardItem;
      await navigator.clipboard.write([new ClipboardItemCtor({ 'image/png': posterBlob })]);
      toast.success('分享卡片已复制到剪贴板');
    } catch {
      toast.error('复制失败，请改为下载 PNG 保存');
    }
  };

  return createPortal(
    <div
      data-testid="share-poster-modal"
      role="dialog"
      aria-modal="true"
      aria-label="分享卡片"
      className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          props.onClose();
        }
      }}
    >
      <div
        className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden"
        style={{
          backgroundColor: 'var(--vb-color-surface, #ffffff)',
          border: '1px solid var(--vb-color-border, #e2e8f0)',
          borderRadius: 'var(--vb-radius-lg, 14px)',
          boxShadow: 'var(--vb-shadow-md, 0 20px 50px rgba(0, 0, 0, 0.25))',
        }}
      >
        <div
          className="flex items-center justify-between px-5 py-3.5"
          style={{ borderBottom: '1px solid var(--vb-color-border, #e2e8f0)' }}
        >
          <h3
            className="text-base font-semibold"
            style={{
              color: 'var(--vb-color-ink, #0f172a)',
              fontFamily: 'var(--vb-font-heading, inherit)',
            }}
          >
            分享卡片
          </h3>
          <button
            type="button"
            onClick={props.onClose}
            aria-label="关闭分享卡片弹窗"
            className="px-2.5 py-1 text-sm transition-opacity hover:opacity-75"
            style={{
              color: 'var(--vb-color-ink-muted, #64748b)',
              borderRadius: 'var(--vb-radius-sm, 6px)',
            }}
          >
            关闭
          </button>
        </div>

        <div
          className="flex flex-wrap items-center justify-between gap-2 px-5 py-3"
          style={{
            backgroundColor: 'var(--vb-color-surface-muted, #f8fafc)',
            borderBottom: '1px solid var(--vb-color-border, #e2e8f0)',
          }}
        >
          <div className="flex flex-wrap gap-2">
            {POSTER_TEMPLATES.map((tpl) => {
              const active = tpl.id === templateId;
              return (
                <button
                  key={tpl.id}
                  type="button"
                  data-testid={`share-template-${tpl.id}`}
                  aria-pressed={active}
                  onClick={() => setTemplateId(tpl.id)}
                  className="px-3.5 py-1 text-xs font-medium transition-opacity hover:opacity-90"
                  style={{
                    borderRadius: 'var(--vb-radius-pill, 9999px)',
                    backgroundColor: active
                      ? 'var(--vb-color-accent, #4f46e5)'
                      : 'var(--vb-color-surface, #ffffff)',
                    color: active
                      ? 'var(--vb-color-accent-ink, #ffffff)'
                      : 'var(--vb-color-ink-secondary, #334155)',
                    border: active
                      ? '1px solid var(--vb-color-accent, #4f46e5)'
                      : '1px solid var(--vb-color-border, #e2e8f0)',
                  }}
                >
                  {tpl.label}
                </button>
              );
            })}
          </div>

          <div
            className="inline-flex p-0.5"
            role="group"
            aria-label="明暗模式"
            style={{
              backgroundColor: 'var(--vb-color-surface, #ffffff)',
              border: '1px solid var(--vb-color-border, #e2e8f0)',
              borderRadius: 'var(--vb-radius-pill, 9999px)',
            }}
          >
            {MODE_OPTIONS.map((opt) => {
              const active = modeOverride === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  data-testid={`share-mode-${opt.id}`}
                  aria-pressed={active}
                  onClick={() => setModeOverride(opt.id)}
                  className="px-2.5 py-1 text-xs font-medium transition-colors"
                  style={{
                    borderRadius: 'var(--vb-radius-pill, 9999px)',
                    backgroundColor: active
                      ? 'var(--vb-color-accent-soft, #eef2ff)'
                      : 'transparent',
                    color: active
                      ? 'var(--vb-color-accent, #4f46e5)'
                      : 'var(--vb-color-ink-muted, #64748b)',
                  }}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>

        <div
          className="flex min-h-[260px] flex-1 items-center justify-center overflow-auto p-5"
          style={{ backgroundColor: 'var(--vb-color-bg, #f1f5f9)' }}
        >
          {errorMsg ? (
            <div className="text-sm text-red-500">{errorMsg}</div>
          ) : previewUrl ? (
            <img
              data-testid="share-poster-preview"
              src={previewUrl}
              alt={`${props.title} 分享卡片`}
              className={`max-h-[54vh] max-w-full transition-opacity ${rendering ? 'opacity-60' : 'opacity-100'}`}
              style={{
                borderRadius: 'var(--vb-radius-md, 10px)',
                border: '1px solid var(--vb-color-border, #e2e8f0)',
                boxShadow: 'var(--vb-shadow-card, 0 8px 24px rgba(0, 0, 0, 0.12))',
              }}
            />
          ) : (
            <div
              className="text-sm"
              style={{ color: 'var(--vb-color-ink-muted, #64748b)' }}
            >
              {rendering ? '生成中...' : ''}
            </div>
          )}
        </div>

        <div
          className="flex flex-wrap items-center justify-end gap-2.5 px-5 py-3.5"
          style={{ borderTop: '1px solid var(--vb-color-border, #e2e8f0)' }}
        >
          {copySupported && (
            <button
              type="button"
              data-testid="share-poster-copy-btn"
              disabled={!posterBlob || rendering}
              onClick={handleCopyImage}
              className="px-4 py-1.5 text-sm font-medium transition-opacity hover:opacity-85 disabled:opacity-50"
              style={{
                borderRadius: 'var(--vb-radius-sm, 6px)',
                border: '1px solid var(--vb-color-border-strong, #cbd5e1)',
                backgroundColor: 'var(--vb-color-surface, #ffffff)',
                color: 'var(--vb-color-ink, #0f172a)',
              }}
            >
              复制图片
            </button>
          )}
          <button
            type="button"
            data-testid="share-poster-download-btn"
            disabled={!posterBlob || rendering}
            onClick={handleDownload}
            className="px-4 py-1.5 text-sm font-medium transition-opacity hover:opacity-90 disabled:opacity-50"
            style={{
              borderRadius: 'var(--vb-radius-sm, 6px)',
              backgroundColor: 'var(--vb-color-accent, #4f46e5)',
              color: 'var(--vb-color-accent-ink, #ffffff)',
            }}
          >
            下载 PNG
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
