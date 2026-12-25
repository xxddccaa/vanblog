'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import Head from 'next/head';
import Layout from '../components/Layout';
import SectionHeading from '../components/SectionHeading';
import { LayoutProps } from '../utils/getLayoutProps';
import AuthorCard, { AuthorCardProps } from '../components/AuthorCard';
import styles from '../styles/nav.module.css';

interface NavTool {
  _id: string;
  name: string;
  url: string;
  logo?: string;
  categoryId: string;
  categoryName?: string;
  description?: string;
  sort: number;
  hide: boolean;
  useCustomIcon: boolean;
  customIcon?: string;
  createdAt: string;
  updatedAt: string;
}

interface NavCategory {
  _id: string;
  name: string;
  description?: string;
  sort: number;
  hide: boolean;
  createdAt: string;
  updatedAt: string;
  toolCount?: number;
}

interface NavData {
  categories: NavCategory[];
  tools: NavTool[];
}

export interface NavPageProps {
  layoutProps: LayoutProps;
  initialNavData: NavData;
  authorCardProps: AuthorCardProps;
}

const defaultIcon = '/yly_tools_logo.png';

export default function NavPage({ initialNavData, authorCardProps, layoutProps }: NavPageProps) {
  const { siteName, description } = layoutProps;
  const [searchString, setSearchString] = useState('');
  const searchInput = useRef<HTMLInputElement>(null);
  const [currentCategory, setCurrentCategory] = useState('');
  const [clientNavData, setClientNavData] = useState<NavData>(initialNavData);
  const [loading, setLoading] = useState(false);
  const query = searchString.trim().toLowerCase();

  // 注入 /nav 菜单项（若尚未配置），派生出新对象而非改动传入的 props，
  // 否则突变不会触发重渲染，首屏会渲染出旧值。
  const layoutOption = useMemo(() => {
    const menus = layoutProps.menus || [];
    if (menus.some((menu) => menu.value === '/nav')) {
      return layoutProps;
    }
    const menusCopy = [...menus];
    menusCopy.splice(6, 0, {
      id: 100,
      name: '导航',
      value: '/nav',
      level: 0,
    });
    return { ...layoutProps, menus: menusCopy };
  }, [layoutProps]);

  // 作者卡默认值回退，同样派生新对象，保证首屏即生效。
  const authorCard = useMemo(() => {
    const next = { ...authorCardProps };
    if (next.author === '作者名字') next.author = '站长';
    if (next.desc === '作者描述') next.desc = '网站管理员';
    if (!next.logo || next.logo === '/logo.svg') {
      next.logo = layoutProps.logo || '/logo.svg';
    }
    return next;
  }, [authorCardProps, layoutProps.logo]);

  const tools = useMemo(() => {
    return (clientNavData.tools || [])
      .filter((tool) => !tool.hide)
      .sort((first, second) => first.sort - second.sort);
  }, [clientNavData.tools]);

  const categories = useMemo(() => {
    const counts = new Map<string, number>();
    for (const { categoryName } of tools) {
      if (categoryName) counts.set(categoryName, (counts.get(categoryName) || 0) + 1);
    }
    const visible = (clientNavData.categories || [])
      .filter((category) => !category.hide)
      .sort((first, second) => first.sort - second.sort)
      .map(({ name }) => ({ name, count: counts.get(name) || 0 }));
    return [{ name: '', count: tools.length }, ...visible];
  }, [clientNavData.categories, tools]);

  const filteredTools = useMemo(() => {
    if (query) {
      return tools.filter((tool) =>
        [tool.name, tool.description, tool.url].some(
          (field) => field?.toLowerCase().includes(query),
        ),
      );
    }
    return currentCategory ? tools.filter((tool) => tool.categoryName === currentCategory) : tools;
  }, [tools, currentCategory, query]);

  useEffect(() => {
    if (initialNavData.tools && initialNavData.tools.length > 0) {
      return;
    }

    const fetchNavData = async () => {
      try {
        setLoading(true);
        const response = await fetch('/api/public/nav/data');
        const result = await response.json();
        if (result.statusCode === 200) {
          setClientNavData(result.data);
        }
      } catch (error) {
        console.error('Failed to fetch nav data:', error);
        setClientNavData(initialNavData);
      } finally {
        setLoading(false);
      }
    };

    void fetchNavData();
  }, [initialNavData]);

  useEffect(() => {
    const handleKeyDown = (ev: KeyboardEvent) => {
      if (ev.defaultPrevented || ev.isComposing || ev.altKey) return;
      const focused = document.activeElement;
      const onControl = focused !== document.body && focused !== searchInput.current;
      if (onControl && !searchInput.current?.closest('[data-nav-directory]')?.contains(focused))
        return;
      const modified = ev.ctrlKey || ev.metaKey;
      if (!modified && /^[a-zA-Z0-9\u4e00-\u9fa5]$/.test(ev.key)) {
        searchInput.current?.focus();
        return;
      }
      const numbered = modified && /^[1-9]$/.test(ev.key);
      if (!numbered && (ev.key !== 'Enter' || onControl)) return;
      const tool = filteredTools[numbered ? Number(ev.key) - 1 : 0];
      if (tool) {
        ev.preventDefault();
        window.open(tool.url, '_blank', 'noopener,noreferrer');
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [filteredTools]);

  return (
    <>
      <Head>
        <title>{`导航 - ${siteName}`}</title>
        <meta name="description" content={description} />
        <meta property="og:title" content={`导航 - ${siteName}`} />
        <meta property="og:description" content={description} />
        <meta property="og:type" content="website" />
      </Head>

      <Layout
        option={layoutOption}
        contentWidthMode={layoutProps.articleWidthMode}
        title={`导航 - ${siteName}`}
        sideBar={<AuthorCard option={authorCard} />}
      >
        <div className={`vb-surface-card ${styles.directory}`} data-nav-directory>
          <SectionHeading
            kind="nav"
            title="导航"
            meta={loading ? undefined : `${tools.length} 个工具 · ${categories.length - 1} 个分类`}
            visuallyHidden
          />
          <label className={styles.search}>
            <svg
              aria-hidden="true"
              width="17"
              height="17"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
            >
              <circle cx="10.5" cy="10.5" r="7" />
              <path d="m16 16 5 5" strokeLinecap="round" />
            </svg>
            <input
              ref={searchInput}
              id="nav-search-bar"
              type="search"
              aria-label="搜索工具"
              placeholder="搜索工具名称、描述或网址"
              value={searchString}
              onChange={(event) => {
                setSearchString(event.target.value);
                if (event.target.value.trim()) setCurrentCategory('');
              }}
            />
            <span className={styles.hint} aria-hidden="true">
              {query ? '回车打开首项 · Ctrl / ⌘ + 数字' : '直接键入即可搜索'}
            </span>
          </label>
          <div className={styles.categories} role="group" aria-label="工具分类">
            {categories.map(({ name, count }) => (
              <button
                key={name}
                type="button"
                aria-pressed={currentCategory === name}
                onClick={() => {
                  setCurrentCategory(name);
                  setSearchString('');
                }}
              >
                {name || '全部工具'} <span>{count}</span>
              </button>
            ))}
          </div>
          <div role="status" className={styles.status}>
            {loading ? '正在加载工具…' : query ? `找到 ${filteredTools.length} 个工具` : null}
          </div>
          {!loading &&
            (filteredTools.length ? (
              <ul className={styles.grid}>
                {filteredTools.map((tool, index) => (
                  <li key={tool._id}>
                    <a
                      className={styles.tool}
                      href={tool.url}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      <img
                        src={(tool.useCustomIcon && tool.customIcon) || tool.logo || defaultIcon}
                        alt=""
                        width="42"
                        height="42"
                        loading="lazy"
                        decoding="async"
                        onError={({ currentTarget }) => {
                          if (currentTarget.getAttribute('src') !== defaultIcon)
                            currentTarget.src = defaultIcon;
                        }}
                      />
                      <span className={styles.identity}>
                        <strong title={tool.name}>{tool.name}</strong>
                        {tool.categoryName && (
                          <span title={tool.categoryName}>{tool.categoryName}</span>
                        )}
                      </span>
                      {query ? (
                        <span className={styles.index}>{index + 1}</span>
                      ) : (
                        <svg
                          aria-hidden="true"
                          width="16"
                          height="16"
                          viewBox="0 0 16 16"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="1.6"
                        >
                          <path
                            d="M3 13 13 3M4 3h9v9"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          />
                        </svg>
                      )}
                      <span className={styles.detail} title={tool.description || tool.url}>
                        {tool.description || tool.url}
                      </span>
                    </a>
                  </li>
                ))}
              </ul>
            ) : (
              <div className={styles.empty}>
                {query
                  ? `没有找到包含“${searchString}”的工具`
                  : currentCategory
                    ? '该分类下暂无可用工具'
                    : '暂无工具'}
                {(query || currentCategory) && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchString('');
                      setCurrentCategory('');
                      searchInput.current?.focus();
                    }}
                  >
                    查看全部工具
                  </button>
                )}
              </div>
            ))}
        </div>
      </Layout>
    </>
  );
}
