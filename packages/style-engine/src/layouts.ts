import type {
  HomeLayoutMode,
  LayoutOption,
  NavbarStyleMode,
  PostLayoutMode,
} from './types.js';

export const HOME_LAYOUTS: readonly LayoutOption<HomeLayoutMode>[] = [
  {
    id: 'classic-sidebar',
    label: '经典双栏（主内容 + 侧栏）',
    description: '左侧展示文章卡片流，右侧保留个人名片、分类与热门标签栏',
  },
  {
    id: 'minimal-list',
    label: '极简单栏（专注文章流）',
    description: '收起侧边栏，单列居中展示清爽紧凑的文章摘要与时间线',
  },
  {
    id: 'magazine-grid',
    label: '杂志网格（首篇聚焦 + 双列卡片）',
    description: '置顶/首篇以宽幅焦点展示，其余文章以均衡双列杂志网格排布',
  },
];

export const POST_LAYOUTS: readonly LayoutOption<PostLayoutMode>[] = [
  {
    id: 'with-toc',
    label: '阅读 + 悬浮目录',
    description: '宽屏下右侧固定文章大纲导航，方便长技术文档快速跳转',
  },
  {
    id: 'focus',
    label: '沉浸单栏（隐藏右侧栏）',
    description: '居中专注排版，最大程度消除阅读过程中的视觉干扰',
  },
];

export const NAVBAR_STYLES: readonly LayoutOption<NavbarStyleMode>[] = [
  {
    id: 'sticky-blur',
    label: '吸顶毛玻璃',
    description: '顶部跟随并在滚动时呈半透明磨砂背板，现代通透',
  },
  {
    id: 'solid',
    label: '纯色实底',
    description: '不透明实底顶栏配合清晰底部分割线，适合高反差/工程风',
  },
  {
    id: 'minimal',
    label: '极简轻盈',
    description: '去除厚重底边框与阴影，保留轻量化标题与导航连接感',
  },
];
