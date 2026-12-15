'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import toast from 'react-hot-toast';
import {
  POSTER_TEMPLATES,
  renderSharePosterBlob,
  type SharePosterTemplateId,
} from './posterCanvas';
import { canEncodeQrText } from '../../utils/qrCode';
import { resolveAbsoluteUrl, resolveSiteOrigin } from '../../utils/seoMetadata';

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
  const [templateId, setTemplateId] = useState<SharePosterTemplateId>('editorial-light');
  const [posterBlob, setPosterBlob] = useState<Blob | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string>('');
  const [rendering, setRendering] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [copySupported, setCopySupported] = useState<boolean>(false);

  useEffect(() => {
    setCopySupported(canCopyPosterImage());
  }, []);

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
        setErrorMsg('海报生成失败，请重试');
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
    link.download = `vanblog-share-${safeSlug}-${templateId}.png`;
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
      aria-label="生成分享卡片"
      className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          props.onClose();
        }
      }}
    >
      <div className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl dark:border-dark-border dark:bg-dark">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-dark-border">
          <div>
            <h3 className="text-base font-semibold text-slate-900 dark:text-dark">
              生成分享卡片
            </h3>
            <p className="text-xs text-slate-500 dark:text-dark-light">
              选择排版模板并保存高清 PNG 分享图（含本文二维码）
            </p>
          </div>
          <button
            type="button"
            onClick={props.onClose}
            aria-label="关闭分享卡片弹窗"
            className="rounded-md px-2.5 py-1 text-sm text-slate-500 hover:bg-slate-100 hover:text-slate-800 dark:text-dark-light dark:hover:bg-dark-hover"
          >
            关闭
          </button>
        </div>

        <div className="flex flex-wrap gap-2 border-b border-slate-100 bg-slate-50/70 px-5 py-3 dark:border-dark-border dark:bg-dark-1">
          {POSTER_TEMPLATES.map((tpl) => {
            const active = tpl.id === templateId;
            return (
              <button
                key={tpl.id}
                type="button"
                data-testid={`share-template-${tpl.id}`}
                aria-pressed={active}
                onClick={() => setTemplateId(tpl.id)}
                className={`rounded-full px-3.5 py-1 text-xs font-medium transition ${
                  active
                    ? 'bg-indigo-600 text-white shadow-sm'
                    : 'bg-white text-slate-700 ring-1 ring-slate-200 hover:bg-slate-100 dark:bg-dark dark:text-dark dark:ring-dark-border'
                }`}
              >
                {tpl.label}（{tpl.width}×{tpl.height}）
              </button>
            );
          })}
        </div>

        <div className="flex min-h-[260px] flex-1 items-center justify-center overflow-auto bg-slate-100/80 p-5 dark:bg-dark-2">
          {errorMsg ? (
            <div className="text-sm text-red-500">{errorMsg}</div>
          ) : previewUrl ? (
            <img
              data-testid="share-poster-preview"
              src={previewUrl}
              alt={`${props.title} 分享海报预览`}
              className="max-h-[54vh] max-w-full rounded-lg border border-slate-200/80 shadow-md dark:border-dark-border"
            />
          ) : (
            <div className="text-sm text-slate-500 dark:text-dark-light">
              {rendering ? '正在生成分享海报...' : '准备预览...'}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 px-5 py-3.5 dark:border-dark-border">
          <div className="text-xs text-slate-500 dark:text-dark-light">
            {copySupported
              ? '可直接复制图片或下载本地 PNG 文件'
              : '当前非 HTTPS 环境，浏览器禁用图片剪贴板，请使用「下载 PNG」'}
          </div>
          <div className="flex items-center gap-2.5">
            {copySupported && (
              <button
                type="button"
                data-testid="share-poster-copy-btn"
                disabled={!posterBlob || rendering}
                onClick={handleCopyImage}
                className="rounded-lg border border-slate-300 bg-white px-4 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-dark-border dark:bg-dark-1 dark:text-dark"
              >
                复制图片
              </button>
            )}
            <button
              type="button"
              data-testid="share-poster-download-btn"
              disabled={!posterBlob || rendering}
              onClick={handleDownload}
              className="rounded-lg bg-indigo-600 px-4 py-1.5 text-sm font-medium text-white shadow-sm hover:bg-indigo-500 disabled:opacity-50"
            >
              下载 PNG
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
