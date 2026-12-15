import type { SiteStatsData } from '../../../api/getSiteStats';
import type { Article } from '../../../types/article';

export const PREVIEW_SITE_NAME = 'VanBlog';

export const PREVIEW_TAGLINE = '写作、发布与沉淀，都在一个安静的工作台里完成。';

export const PREVIEW_FIXTURE_POSTS: Article[] = [
  {
    id: 90001,
    title: '用一套设计令牌统一前后台的视觉语言',
    content: '配色、圆角、阴影与排版全部收敛到同一份令牌，改一处，全站同步。',
    category: '设计系统',
    categories: ['设计系统'],
    tags: ['设计令牌', '主题'],
    createdAt: '2026-03-18T09:00:00.000Z',
    updatedAt: '2026-03-18T09:00:00.000Z',
    top: 1,
    private: false,
  },
  {
    id: 90002,
    title: '静态站点为什么仍然值得认真做',
    content: '首屏速度、可缓存性和长期可维护性，是内容型站点最朴素也最有效的护城河。',
    category: '工程实践',
    categories: ['工程实践'],
    tags: ['性能', '缓存'],
    createdAt: '2026-03-09T09:00:00.000Z',
    updatedAt: '2026-03-09T09:00:00.000Z',
    private: false,
  },
  {
    id: 90003,
    title: '写给技术作者的排版清单',
    content: '行宽、行高、代码块与引用块的呼吸感，决定了读者能不能读完一篇长文。',
    category: '写作',
    categories: ['写作'],
    tags: ['排版', '阅读体验'],
    createdAt: '2026-02-27T09:00:00.000Z',
    updatedAt: '2026-02-27T09:00:00.000Z',
    private: false,
  },
];

export const PREVIEW_SITE_STATS: SiteStatsData = {
  postNum: 36,
  tagNum: 18,
  categoryNum: 6,
  totalWordCount: 48600,
};

export const PREVIEW_ARTICLE_MARKDOWN = `## 为什么预览要用真实页面

每一次风格调整，都应该对应读者最终看到的页面：同一套颜色令牌、同一份 Markdown 样式、同一组明暗规则。

> 预览不该是一张示意图，而应该呈现真实的阅读节奏。

### 一篇文章需要的层次

1. **标题与结构层次**：标题和元信息先帮助读者判断主题，再由段落、引用、*斜体注解*、\`content\` 行内标记与列表承接内容。
2. **强调与对比度边界**：**整体层次清晰而克制**，不同表面的明暗变化和色彩点缀需要平衡，不能抢走正文的注意力。

| 设计项 | 作用 | 关注点 |
| --- | --- | --- |
| 正文字色 | 保证长文可读 | 明暗模式都保持对比度 |
| 强调色 | 标出链接与操作 | 避免大面积铺色 |
| 内容宽度 | 控制阅读速度 | 桌面与手机分别检查 |

~~~ts
type ThemeDraft = {
  color: string;
  surface: string;
};

const applyTheme = (draft: ThemeDraft) => draft.color || draft.surface;
~~~

段落间距、行宽和字号一起构成阅读节奏。切换设备预览时，也要留意标题是否挤成一团、表格是否撑破页面。`;
