'use client';

import React, { useEffect, useLayoutEffect, useState } from 'react';
import {
  DEFAULT_STYLE_CONFIG,
  normalizeStyleConfig,
  type StyleConfigV1,
  type StyleMode,
} from '@vanblog/style-engine';
import { defaultMenu } from '../../../api/getAllData';
import type { AuthorCardProps } from '../../../components/AuthorCard';
import HomeFeed, { type HomeFeedProps } from '../../../components/HomeFeed';
import PostPages from '../../../page-components/post/[id]';
import { applyCompiledStyleToDocument, StyleConfigProvider } from '../../../utils/styleContext';
import type { LayoutProps } from '../../../utils/getLayoutProps';
import {
  PREVIEW_ARTICLE_MARKDOWN,
  PREVIEW_FIXTURE_POSTS,
  PREVIEW_SITE_NAME,
  PREVIEW_SITE_STATS,
  PREVIEW_TAGLINE,
} from './fixtures';

const UPDATE_MESSAGE = 'vanblog:style-preview:update';
const READY_MESSAGE = 'vanblog:style-preview:ready';

type PreviewView = 'home' | 'post';

interface PreviewDraft {
  config: StyleConfigV1;
  mode: StyleMode;
  view: PreviewView;
  siteName: string;
}

const previewMenus = defaultMenu.filter((menu) =>
  ['/', '/archive', '/category', '/tag', '/about'].includes(menu.value),
);

const previewAuthor: AuthorCardProps = {
  author: 'VanBlog 编辑部',
  desc: PREVIEW_TAGLINE,
  logo: '/logo.svg',
  logoDark: '/logo.svg',
  postNum: PREVIEW_SITE_STATS.postNum,
  catelogNum: PREVIEW_SITE_STATS.categoryNum,
  tagNum: PREVIEW_SITE_STATS.tagNum,
  enableComment: 'false',
  socials: [],
  showSubMenu: 'false',
  showRSS: 'false',
};

function createPreviewLayoutProps(
  siteName: string,
  config: StyleConfigV1,
  mode: StyleMode,
): LayoutProps {
  return {
    description: PREVIEW_TAGLINE,
    ipcNumber: '',
    since: '2020-01-01T00:00:00.000Z',
    ipcHref: '',
    gaBeianNumber: '',
    gaBeianUrl: '',
    gaBeianLogoUrl: '',
    copyrightAggreement: '',
    logo: '/logo.svg',
    categories: ['设计系统', '工程实践', '写作'],
    favicon: '/logo.svg',
    siteName,
    siteDesc: PREVIEW_TAGLINE,
    baiduAnalysisID: '',
    gaAnalysisID: '',
    logoDark: '/logo.svg',
    version: '',
    menus: previewMenus,
    showSubMenu: 'false',
    showAdminButton: 'false',
    showFriends: 'false',
    headerLeftContent: 'siteName',
    enableComment: 'false',
    defaultTheme: mode,
    enableCustomizing: 'false',
    showDonateButton: 'false',
    showCopyRight: 'false',
    showRSS: 'false',
    showExpirationReminder: 'false',
    openArticleLinksInNewWindow: 'false',
    showEditButton: 'false',
    subMenuOffset: 0,
    customCss: '',
    customScript: '',
    customHtml: '',
    customHead: [],
    homePageSize: PREVIEW_FIXTURE_POSTS.length,
    privateSite: 'false',
    codeMaxLines: 8,
    articleWidthMode: 'standard',
    showRunningTime: 'false',
    styleConfig: config,
  };
}

const previewArticle = { ...PREVIEW_FIXTURE_POSTS[0], content: PREVIEW_ARTICLE_MARKDOWN };
const previewNav = { pre: PREVIEW_FIXTURE_POSTS[1], next: PREVIEW_FIXTURE_POSTS[2] };

export default function ThemePreviewClient(props: {
  articleHtml: string;
  articles: HomeFeedProps['articles'];
}) {
  const [draft, setDraft] = useState<PreviewDraft>({
    config: DEFAULT_STYLE_CONFIG,
    mode: DEFAULT_STYLE_CONFIG.defaultMode,
    view: 'home',
    siteName: PREVIEW_SITE_NAME,
  });

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (window.parent === window || event.source !== window.parent || event.origin !== window.location.origin) {
        return;
      }
      const data = event.data;
      if (!data || typeof data !== 'object' || data.type !== UPDATE_MESSAGE) {
        return;
      }
      if (!data.config || typeof data.config !== 'object' || Array.isArray(data.config) ||
          !['light', 'dark'].includes(data.mode) || !['home', 'post'].includes(data.view)) return;
      const config = normalizeStyleConfig(data.config);
      setDraft({
        config,
        mode: data.mode,
        view: data.view,
        siteName:
          typeof data.siteName === 'string' && data.siteName
            ? data.siteName
            : PREVIEW_SITE_NAME,
      });
    };

    window.addEventListener('message', handleMessage);
    if (window.parent !== window) {
      window.parent.postMessage({ type: READY_MESSAGE }, window.location.origin);
    }
    return () => window.removeEventListener('message', handleMessage);
  }, []);

  useLayoutEffect(() => {
    applyCompiledStyleToDocument(draft.config, draft.mode);
  }, [draft.config, draft.mode]);

  const layoutProps = createPreviewLayoutProps(draft.siteName, draft.config, draft.mode);
  return (
    <StyleConfigProvider
      siteStyleConfig={draft.config}
      preview
      previewPathname={draft.view === 'home' ? '/' : `/post/${previewArticle.id}`}
    >
      <div
        inert
        data-testid="style-preview-root"
        data-preview-view={draft.view}
        style={{
          minHeight: '100vh',
          backgroundColor: 'var(--vb-color-bg)',
          color: 'var(--vb-color-ink)',
          fontFamily: 'var(--vb-font-body)',
        }}
      >
        {draft.view === 'post' ? (
          <PostPages
            article={previewArticle}
            previewNav={previewNav}
            layoutProps={layoutProps}
            initialRenderedHtml={props.articleHtml}
            author={previewAuthor.author}
            showSubMenu="false"
            pay={[]}
            payDark={[]}
          />
        ) : (
          <HomeFeed
            layoutProps={layoutProps}
            authorCardProps={previewAuthor}
            currPage={1}
            totalPosts={PREVIEW_SITE_STATS.postNum}
            articles={props.articles}
            preview
            previewStats={PREVIEW_SITE_STATS}
          />
        )}
      </div>
    </StyleConfigProvider>
  );
}
