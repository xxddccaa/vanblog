import {
  ApartmentOutlined,
  BgColorsOutlined,
  CompassOutlined,
  ContainerOutlined,
  DatabaseOutlined,
  FileTextOutlined,
  FolderOutlined,
  FormOutlined,
  HomeOutlined,
  MessageOutlined,
  MoonOutlined,
  PictureOutlined,
  ProjectOutlined,
  SearchOutlined,
  SettingOutlined,
  SmileOutlined,
  SunOutlined,
  ToolOutlined,
} from '@ant-design/icons';
import { ADMIN_STYLE_PRESETS } from '@vanblog/style-engine';
import { history } from '@umijs/max';
import { Input, Modal } from 'antd';
import pinyin from 'pinyin-match';
import { useEffect, useMemo, useRef, useState } from 'react';

export interface CommandPaletteItem {
  id: string;
  label: string;
  group: '导航' | '快捷操作';
  keywords: string;
  path?: string;
  presetId?: string;
  shortcut?: string;
  requiresAdmin?: boolean;
  requiresSuperAdmin?: boolean;
  icon: React.ReactNode;
}

export const buildCommandPaletteItems = (options: {
  isAdmin: boolean;
  isSuperAdmin: boolean;
  theme: 'light' | 'dark';
}): CommandPaletteItem[] => {
  const allItems: CommandPaletteItem[] = [
    {
      id: 'nav-article',
      label: '文章管理',
      group: '导航',
      keywords: 'article post 文章 管理 写作',
      path: '/article',
      icon: <FormOutlined />,
    },
    {
      id: 'nav-draft',
      label: '草稿管理',
      group: '导航',
      keywords: 'draft 草稿 未发布',
      path: '/draft',
      icon: <ContainerOutlined />,
    },
    {
      id: 'nav-moment',
      label: '动态管理',
      group: '导航',
      keywords: 'moment 动态 说说',
      path: '/moment',
      icon: <MessageOutlined />,
    },
    {
      id: 'nav-document',
      label: '私密文档',
      group: '导航',
      keywords: 'document docs 私密 文档',
      path: '/document',
      icon: <FolderOutlined />,
    },
    {
      id: 'nav-mindmap',
      label: '思维导图',
      group: '导航',
      keywords: 'mindmap 导图',
      path: '/mindmap',
      icon: <ApartmentOutlined />,
    },
    {
      id: 'nav-static',
      label: '图片管理',
      group: '导航',
      keywords: 'image picture static media 图片 图床',
      path: '/static/img',
      icon: <PictureOutlined />,
    },
    {
      id: 'nav-nav',
      label: '导航管理',
      group: '导航',
      keywords: 'nav links 导航 工具',
      path: '/nav',
      icon: <CompassOutlined />,
    },
    {
      id: 'nav-welcome',
      label: '分析概览',
      group: '导航',
      keywords: 'dashboard analytics stats welcome 分析 概览 统计',
      path: '/welcome',
      requiresAdmin: true,
      icon: <SmileOutlined />,
    },
    {
      id: 'nav-site-setting',
      label: '系统设置',
      group: '导航',
      keywords: 'settings config theme 站点 系统 设置 主题',
      path: '/site/setting',
      requiresAdmin: true,
      icon: <SettingOutlined />,
    },
    {
      id: 'nav-admin-style',
      label: '后台风格工作台',
      group: '导航',
      keywords: 'admin style theme preset 后台 风格 工作台 配色 主题',
      path: '/site/setting?tab=adminStyle',
      requiresAdmin: true,
      icon: <BgColorsOutlined />,
    },
    {
      id: 'nav-site-comment',
      label: '评论管理',
      group: '导航',
      keywords: 'comment moderation 评论 审核',
      path: '/site/comment',
      requiresAdmin: true,
      requiresSuperAdmin: true,
      icon: <MessageOutlined />,
    },
    {
      id: 'nav-site-data',
      label: '数据管理',
      group: '导航',
      keywords: 'data backup category tag 数据 分类 标签 备份',
      path: '/site/data',
      requiresAdmin: true,
      icon: <DatabaseOutlined />,
    },
    {
      id: 'nav-site-custom',
      label: '自定义页面',
      group: '导航',
      keywords: 'custom page 自定义 页面',
      path: '/site/customPage',
      requiresAdmin: true,
      icon: <FileTextOutlined />,
    },
    {
      id: 'nav-site-pipeline',
      label: '流水线',
      group: '导航',
      keywords: 'pipeline webhook automation 流水线',
      path: '/site/pipeline',
      requiresAdmin: true,
      icon: <ToolOutlined />,
    },
    {
      id: 'nav-site-log',
      label: '日志管理',
      group: '导航',
      keywords: 'logs system 日志',
      path: '/site/log',
      requiresAdmin: true,
      icon: <FileTextOutlined />,
    },
    {
      id: 'nav-about',
      label: '关于站点',
      group: '导航',
      keywords: 'about 关于',
      path: '/about',
      icon: <ProjectOutlined />,
    },
    {
      id: 'action-toggle-theme',
      label: options.theme === 'dark' ? '切换为亮色模式' : '切换为暗色模式',
      group: '快捷操作',
      keywords: 'theme dark light 切换 主题 暗色 亮色',
      icon: options.theme === 'dark' ? <SunOutlined /> : <MoonOutlined />,
    },
    {
      id: 'action-open-site',
      label: '在新标签页打开主站',
      group: '快捷操作',
      keywords: 'home website 主站 前台',
      icon: <HomeOutlined />,
    },
    ...ADMIN_STYLE_PRESETS.map((preset) => ({
      id: `action-admin-preset-${preset.id}`,
      label: `后台风格：${preset.label}`,
      group: '快捷操作' as const,
      keywords: `admin style theme preset ${preset.id} ${preset.label} 风格 主题 配色`,
      presetId: preset.id,
      icon: <BgColorsOutlined />,
    })),
  ];

  return allItems.filter((item) => {
    if (item.requiresSuperAdmin && !options.isSuperAdmin) return false;
    if (item.requiresAdmin && !options.isAdmin) return false;
    return true;
  });
};

export const filterCommandPaletteItems = (
  items: CommandPaletteItem[],
  query: string,
): CommandPaletteItem[] => {
  const trimmed = query.trim().toLowerCase();
  if (!trimmed) {
    return items;
  }

  return items.filter((item) => {
    const haystack = `${item.label} ${item.path || ''} ${item.keywords}`.toLowerCase();
    if (haystack.includes(trimmed)) {
      return true;
    }
    return Boolean(pinyin.match(item.label, trimmed));
  });
};

export default function AdminCommandPalette(props: {
  open: boolean;
  onClose: () => void;
  onToggleOpen: () => void;
  onToggleTheme: () => void;
  onSelectPreset?: (presetId: string) => void;
  isAdmin: boolean;
  isSuperAdmin: boolean;
  theme: 'light' | 'dark';
}) {
  const {
    open,
    onClose,
    onToggleOpen,
    onToggleTheme,
    onSelectPreset,
    isAdmin,
    isSuperAdmin,
    theme,
  } = props;
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<any>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const items = useMemo(
    () => buildCommandPaletteItems({ isAdmin, isSuperAdmin, theme }),
    [isAdmin, isSuperAdmin, theme],
  );
  const filtered = useMemo(() => filterCommandPaletteItems(items, query), [items, query]);
  const getOptionId = (id: string) => `admin-command-palette-option-${id}`;
  const activeItem = filtered[activeIndex];
  const activeDescendantId = open && activeItem ? getOptionId(activeItem.id) : undefined;

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        onToggleOpen();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onToggleOpen]);

  useEffect(() => {
    if (!open) {
      setQuery('');
      setActiveIndex(0);
      return;
    }
    const timer = window.setTimeout(() => {
      inputRef.current?.focus?.();
    }, 30);
    return () => window.clearTimeout(timer);
  }, [open]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  useEffect(() => {
    if (!open || !listRef.current) {
      return;
    }
    const activeEl = listRef.current.querySelector<HTMLElement>('.admin-command-palette-item.is-active');
    if (activeEl && typeof activeEl.scrollIntoView === 'function') {
      activeEl.scrollIntoView({ block: 'nearest' });
    }
  }, [open, activeIndex, filtered.length]);

  const executeItem = (item?: CommandPaletteItem) => {
    if (!item) return;
    onClose();
    if (item.path) {
      history.push(item.path);
      return;
    }
    if (item.presetId) {
      onSelectPreset?.(item.presetId);
      return;
    }
    if (item.id === 'action-toggle-theme') {
      onToggleTheme();
      return;
    }
    if (item.id === 'action-open-site') {
      window.open('/', '_blank', 'noopener,noreferrer');
    }
  };

  const handleInputKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    // Let IME finish composition before intercepting arrow navigation or Enter execution.
    const isComposing =
      Boolean((event.nativeEvent as KeyboardEvent | undefined)?.isComposing) ||
      event.keyCode === 229 ||
      event.key === 'Process';
    if (isComposing) {
      return;
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActiveIndex((prev) => (filtered.length ? (prev + 1) % filtered.length : 0));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActiveIndex((prev) =>
        filtered.length ? (prev - 1 + filtered.length) % filtered.length : 0,
      );
    } else if (event.key === 'Enter') {
      event.preventDefault();
      executeItem(filtered[activeIndex]);
    }
  };

  return (
    <Modal
      open={open}
      onCancel={onClose}
      footer={null}
      closable={false}
      width={520}
      className="admin-command-palette-modal"
      styles={{ body: { padding: 12 } }}
    >
      <div data-testid="admin-command-palette">
        <Input
          ref={inputRef}
          prefix={<SearchOutlined style={{ opacity: 0.6 }} />}
          placeholder="搜索页面或快捷操作（支持拼音，↑↓ 选择，Enter 跳转）..."
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={handleInputKeyDown}
          variant="borderless"
          className="admin-command-palette-input"
          role="combobox"
          aria-expanded={open}
          aria-controls="admin-command-palette-listbox"
          aria-activedescendant={activeDescendantId}
        />
        <div
          id="admin-command-palette-listbox"
          ref={listRef}
          className="admin-command-palette-list"
          role="listbox"
        >
          {filtered.length === 0 ? (
            <div className="admin-command-palette-empty">未找到匹配的页面或操作</div>
          ) : (
            filtered.map((item, idx) => {
              const isSelected = idx === activeIndex;
              return (
                <button
                  key={item.id}
                  id={getOptionId(item.id)}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  className={`admin-command-palette-item ${isSelected ? 'is-active' : ''}`}
                  onMouseEnter={() => setActiveIndex(idx)}
                  onClick={() => executeItem(item)}
                >
                  <span className="admin-command-palette-item-icon">{item.icon}</span>
                  <span className="admin-command-palette-item-label">{item.label}</span>
                  {item.path ? (
                    <span className="admin-command-palette-item-path">{item.path}</span>
                  ) : (
                    <span className="admin-command-palette-item-tag">{item.group}</span>
                  )}
                </button>
              );
            })
          )}
        </div>
      </div>
    </Modal>
  );
}
