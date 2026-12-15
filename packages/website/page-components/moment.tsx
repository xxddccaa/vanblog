'use client';

import React, { useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import toast from 'react-hot-toast';
import dayjs from 'dayjs';
import relativeTime from 'dayjs/plugin/relativeTime';
import zhCN from 'dayjs/locale/zh-cn';
import Layout from '../components/Layout';
import SectionHeading from '../components/SectionHeading';
import { LayoutProps } from '../utils/getLayoutProps';
import { getMoments, createMoment } from '../api/getMoments';
import AuthorCard from '../components/AuthorCard';
import RenderedMarkdown from '../components/RenderedMarkdown';
import ImageUpload from '../components/ImageUpload';
import styles from './link-moment.module.css';

const MarkdownClient = dynamic(() => import('../components/Markdown'), {
  ssr: false,
});

dayjs.extend(relativeTime);
dayjs.locale(zhCN);

export interface Moment {
  id: number;
  content: string;
  createdAt: string;
  updatedAt: string;
  initialRenderedHtml?: string;
}

export interface MomentPageProps extends LayoutProps {
  initialMoments: Moment[];
  initialTotal: number;
  authorCardProps: any;
}

export default function MomentPage({
  initialMoments,
  initialTotal,
  authorCardProps,
  ...layoutProps
}: MomentPageProps) {
  const [moments, setMoments] = useState<Moment[]>(initialMoments || []);
  const [total, setTotal] = useState(initialTotal || 0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(false);
  const [newMoment, setNewMoment] = useState('');
  const [isAdmin, setIsAdmin] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [justPublished, setJustPublished] = useState(false);
  const pageSize = 10;

  useEffect(() => {
    const token = localStorage.getItem('token') || sessionStorage.getItem('token');
    setIsAdmin(!!token);
  }, []);

  useEffect(() => {
    if (initialMoments.length === 0 && initialTotal === 0) {
      void loadMoments(1, true);
    }
  }, [initialMoments.length, initialTotal]);

  const loadMoments = async (currentPage: number, replace = false) => {
    setLoading(true);
    try {
      const data = await getMoments({ page: currentPage, pageSize, sortCreatedAt: 'desc' });
      if (replace) {
        setMoments(data.moments);
      } else {
        // 发布新动态会把整体顺序前移一位，导致下一页首条与当前页末条重复；
        // 追加时按 id 去重，避免重复渲染与 React key 冲突。
        setMoments((prev) => {
          const seen = new Set(prev.map((m) => m.id));
          const additions = (data.moments || []).filter((m) => !seen.has(m.id));
          return [...prev, ...additions];
        });
      }
      setTotal(data.total);
    } catch (error) {
      if (currentPage === 1 && replace) {
        toast.error('加载动态失败');
      }
    } finally {
      setLoading(false);
    }
  };

  const handleLoadMore = () => {
    const nextPage = page + 1;
    setPage(nextPage);
    void loadMoments(nextPage);
  };

  const handleImageInsert = (markdown: string) => {
    const textarea = document.querySelector('textarea') as HTMLTextAreaElement | null;
    if (textarea) {
      const start = textarea.selectionStart;
      const end = textarea.selectionEnd;
      const text = newMoment;
      const before = text.substring(0, start);
      const after = text.substring(end);
      const newText = before + markdown + after;
      setNewMoment(newText);
      setTimeout(() => {
        textarea.focus();
        textarea.setSelectionRange(start + markdown.length, start + markdown.length);
      }, 0);
      return;
    }

    setNewMoment((prev) => prev + markdown);
  };

  const handleSubmitMoment = async () => {
    if (!newMoment.trim()) {
      toast.error('动态内容不能为空');
      return;
    }

    setSubmitting(true);
    try {
      const token = localStorage.getItem('token') || sessionStorage.getItem('token');
      const response = await createMoment({ content: newMoment.trim() }, token!);
      toast.success('发布成功');
      const currentContent = newMoment.trim();
      setNewMoment('');
      const newMomentItem = {
        id: response.id || Date.now(),
        content: currentContent,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      setMoments((prev) => [newMomentItem, ...prev]);
      setTotal((prev) => prev + 1);
      setJustPublished(true);
      setTimeout(() => setJustPublished(false), 3000);
    } catch (error) {
      console.error('发布动态失败:', error);
      toast.error('发布失败');
    } finally {
      setSubmitting(false);
    }
  };

  const formatTime = (dateString: string) => {
    try {
      const now = dayjs();
      const target = dayjs(dateString);
      const diffInMinutes = now.diff(target, 'minute');
      const diffInHours = now.diff(target, 'hour');
      const diffInDays = now.diff(target, 'day');
      if (diffInMinutes < 1) return '刚刚';
      if (diffInMinutes < 60) return `${diffInMinutes}分钟前`;
      if (diffInHours < 24) return `${diffInHours}小时前`;
      if (diffInDays < 30) return `${diffInDays}天前`;
      return target.format('YYYY-MM-DD');
    } catch {
      return dateString;
    }
  };

  const hasMore = moments.length < total;

  return (
    <Layout
      option={layoutProps}
      contentWidthMode={layoutProps.articleWidthMode}
      title={`动态 - ${layoutProps.siteName}`}
      sideBar={<AuthorCard option={authorCardProps} />}
    >
      <div className={styles.page}>
        <SectionHeading kind="moment" title="动态" meta={`${total} 条动态`} visuallyHidden />

        {isAdmin && (
          <div className={styles.composer}>
            <label htmlFor="moment-content">发布动态</label>
            <textarea
              id="moment-content"
              value={newMoment}
              onChange={(event) => setNewMoment(event.target.value)}
              placeholder="分享一下你的想法..."
              rows={4}
            />
            <div className={styles.actions}>
              <ImageUpload onImageInsert={handleImageInsert} disabled={submitting} />
              <button
                onClick={handleSubmitMoment}
                disabled={submitting || !newMoment.trim()}
                className={styles.publish}
              >
                {submitting ? '发布中...' : '发布动态'}
              </button>
            </div>
          </div>
        )}

        {moments.length > 0 && (
          <ol className={styles.timeline}>
            {moments.map((moment, index) => (
              <li key={moment.id} className={styles.entry}>
                <div className={styles.timestamp}>
                  <time dateTime={moment.createdAt} suppressHydrationWarning>
                    {formatTime(moment.createdAt)}
                  </time>
                  {justPublished && index === 0 && <span role="status">刚刚发布</span>}
                </div>
                <div className={styles.content}>
                  {moment.initialRenderedHtml ? (
                    <RenderedMarkdown
                      html={moment.initialRenderedHtml}
                      content={moment.content}
                      embedded
                    />
                  ) : (
                    <MarkdownClient content={moment.content} embedded />
                  )}
                </div>
              </li>
            ))}
          </ol>
        )}

        {moments.length === 0 && !loading && (
          <p className={styles.empty} role="status">
            还没有任何动态
          </p>
        )}

        {hasMore && (
          <button onClick={handleLoadMore} disabled={loading} className={styles.more}>
            {loading ? '加载中...' : '加载更多'}
          </button>
        )}

        {loading && page === 1 && (
          <p className={styles.empty} role="status">
            加载中...
          </p>
        )}
      </div>
    </Layout>
  );
}
