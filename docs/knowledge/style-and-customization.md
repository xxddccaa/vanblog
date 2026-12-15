# 风格工作台、ISR、自定义注入与站点扩展（Style, ISR & Site Extras）

> 风险分级：**站点基础元数据（`meta:write`）L2；风格工作台/ISR/自定义注入/导航工具/音乐/字体/HTTPS 配置 L2–L3**。本文汇集后台分散在「系统设置」「数据管理」「导航管理」中的外观与扩展功能，讲清哪些能通过 API Token 改、哪些会意外触发全站重启。

---

## 1. 是什么与模块全景

除了写文章之外，VanBlog 后台还包含一套完整的外观定制、缓存刷新和个人门户扩展功能：
- **风格工作台 & 后台外观**：基于 `@vanblog/style-engine`（`StyleConfigV1` / `AdminStyleConfigV1`）实时预览与保存前后台视觉预设、密度、字阶与后台左侧菜单排序。
- **ISR 增量渲染与高级设置**：控制前台是「内容变更即刷新（`onDemand`）」还是「定时延时（`delay`）」，以及登录重试锁定与 Caddy HTTPS 策略。
- **自定义注入与字体（`Customizing` / `Font`）**：向全站注入自定义 CSS/HTML/Head/JS 与鼠绘/雪花/粒子特效，以及上传自定义 Web 字体。
- **站点扩展（`NavManage` / `DataManage`）**：导航工具箱、友链、打赏码、社交链接、顶部菜单、自定义关于页与背景音乐播放器。

---

## 2. 核心机制与代码位置

| 子模块 | 后台页面 | 后端控制器 |
| --- | --- | --- |
| 风格工作台 | `packages/admin/src/components/StyleWorkbench/`、`AdminStyle.tsx`、`AdminLayout.jsx` | [`setting.controller.ts`](../../packages/server/src/controller/admin/setting/setting.controller.ts)、`packages/website/app/preview/theme/` |
| 自定义代码与特效 | `packages/admin/src/pages/SystemConfig/tabs/Customizing.jsx`、`AnimationEffects/` | `setting.controller.ts`（`/layout`） |
| 字体管理 | `packages/admin/src/pages/SystemConfig/tabs/Font.jsx` | [`font.controller.ts`](../../packages/server/src/controller/admin/font/font.controller.ts)、`setting.controller.ts`（`/font`） |
| ISR 与登录/HTTPS | `Advance.jsx`、`Caddy.jsx` | [`isr.controller.ts`](../../packages/server/src/controller/admin/isr/isr.controller.ts)、[`caddy.controller.ts`](../../packages/server/src/controller/admin/caddy/caddy.controller.ts)、`setting.controller.ts`（`/login`） |
| 导航工具箱与图标 | [`packages/admin/src/pages/NavManage/`](../../packages/admin/src/pages/NavManage/index.jsx) | `nav-category.controller.ts`、`nav-tool.controller.ts`、`icon.controller.ts` |
| 音乐与数据管理 | `packages/admin/src/pages/DataManage/` | `music.controller.ts`、`meta/*`、`category/`、`tag/` |

---

## 3. 接口与权限归属清单

### A. 授予 `meta:write` Scope 即可通过 API Token 操作的接口

| 模块 | 允许的接口 |
| --- | --- |
| 分类与标签 | `POST/PUT/DELETE /api/admin/category*`、`POST /api/admin/category/init-sort`、`POST /api/admin/tag/sync`、`PUT/DELETE /api/admin/tag/:name` |
| 站点基础信息 | `GET /api/admin/meta/site`（`PUT /api/admin/meta/site` 会修改 `privateSite` 并重启前台，需 `admin:full`） |
| 导航菜单 | `GET/PUT /api/admin/meta/menu`、`POST /api/admin/meta/menu/reset` |
| 友链 / 关于 / 社交 / 打赏 | `GET/PUT/POST/DELETE` 分别对应 `/api/admin/meta/link`、`/meta/about`、`/meta/social`、`/meta/reward` |

### B. 仅限超级管理员（会话或 `admin:full`）的高危/扩展接口

| 模块 | 接口路径 | 关键副作用与说明 |
| --- | --- | --- |
| 后台样式与菜单 | `GET/PUT /api/admin/setting/adminTheme`、`adminLayout` | `PUT` 会触发全站 ISR |
| 自定义注入与动效 | `GET/PUT /api/admin/setting/layout` | 含 `script`、`html`、`css`、`head`、`animations`；`PUT` 触发全站 ISR |
| Web 字体 | `POST /api/admin/font/upload`、`GET/PUT /api/admin/setting/font` | `PUT /setting/font` 触发全站 ISR |
| ISR 调度 | `GET/PUT/POST /api/admin/isr` | `POST` 强制全站刷新；**`PUT` 更新模式后会向 `website:3011/restart` 发指令重启前台服务** |
| 登录安全与 HTTPS | `GET/PUT /api/admin/setting/login`、`GET/PUT /api/admin/caddy/https`、`/log`、`/config` | 控制登录失败锁定期、JWT 过期时间与自动 HTTPS |
| 导航工具箱（`nav:write`） | `/api/admin/nav-category*`、`/api/admin/nav-tool*` | 管理前台 `/nav` 导航页分类与工具卡片（MCP：`manage_nav_categories`、`manage_nav_tools`） |
| 导航自定义图标（`admin:full`） | `/api/admin/icon*` | 管理自定义图标库 |
| 背景音乐 | `/api/admin/music/upload`、`all`、``、`/:sign`、`/setting`、`/playlist/update` | 上传音频、配置歌单 |

---

## 4. 安全边界与常见坑点

1. **改 ISR 模式会重启 `website` 容器内进程**：`PUT /api/admin/isr` 会调用 `websiteProvider.restart(...)` 请求 `website:3011/restart`，导致前台短暂重启；仅需立即生效内容时请调用 `POST /api/admin/isr` 而不是 `PUT`。
2. **自定义 `<script>` 受 Caddy CSP 约束**：和自定义页面同理，Caddy 默认 CSP 禁止 `'unsafe-inline'`，在 `Customizing` 中写内联 `<script>` 可能被拦截；优先使用外部同源脚本或谨慎评估 CSP 策略。
3. **风格工作台预览隔离**：后台实时调样式时通过同源 iframe 加载 `/preview/theme`（只读固定样例，带 `private, no-store` 与 `X-Robots-Tag: noindex, nofollow`），不会向数据库写入任何草稿样式，直到显式点击保存。
4. **为什么 `/nav` 工具箱需要独立勾选 `nav:write`？**：历史设计中 `meta:write` 仅管理顶部菜单 `/api/admin/meta/menu`、友链与分类标签；现已新增专门的 `nav:write` scope 放行 `/api/admin/nav-category*` 与 `/api/admin/nav-tool*`（自定义图标 `/api/admin/icon*` 仍需 `admin:full`）。

---

## 5. AI 交互方式与后续接入建议

- **当前立即可用**：
  - 勾选 `meta:write` 可通过 `packages/mcp` 的 `manage_category`、`manage_tag`、`get_about`、`update_about`、`manage_links`、`manage_menus` 维护分类、标签、友链、顶部菜单与关于页。
  - 勾选 `nav:write` 可通过 `manage_nav_categories` 与 `manage_nav_tools` 在 `/nav` 工具箱收录与排序导航卡片。
- **下阶段扩展建议**：
  - 若希望 AI 帮你调整博客视觉风格（`vanblog-style-tuner`），建议仅允许 AI 生成 `StyleConfigV1` 配置草案，由人在风格工作台 `/preview/theme` 实时看效果后点击保存。
