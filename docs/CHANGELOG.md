# Changelog

### [2.2.1](https://github.com/xxddccaa/vanblog/compare/v2.2.0...v2.2.1) (2026-12-30)

### 优化与修复

* **markdown-plugins / admin:** 为 ByteMD 编辑器扩展语法、图表（Diagrams）与 HTML 预览插件补齐速查帮助（cheatsheet）并优化 ByteMD 侧栏样式
* **editor:** 修复下标语法转义、块级插入光标对齐、多行选区包裹行为及暗色模式下工具栏下拉标题显示，新增 `editorActions` 工具与对应单测

### [2.2.0](https://github.com/xxddccaa/vanblog/compare/v2.1.10...v2.2.0) (2026-12-29)

### 架构重构与新功能

* **markdown / sandbox:** 抽离共享 `@vanblog/markdown-plugins` 工作区包，将 HTML 沙箱宿主升级为确定性 SHA-256 hash CSP 并启用版本化不可变缓存，修复热缓存 boot 监听竞态、Overlay 焦点守卫与暗色模式隔离；前后台接入编号公式间距增强器
* **website:** 重构专栏页（`/series`）为杂志书目/单色编辑风并升级无图硬装书封，重构作品页（`/works`）为克制单列文章流与交互试玩体验；统一全站页头、移动端表格/公式/摘要排版及 Mermaid 暗色对比度，修复 `bfcache`、SEO/a11y 与客户端边界
* **server / storage:** 停用高频领域 `vanblog_records` 双写，恢复 `vanblog_series_items` 与 `vanblog_article_revisions` 的可延迟文章外键，引入版本化 Schema 迁移、慢查询索引与 SQL 下推，优化 PG/Redis 热路径与 single-flight 缓存；新增全局异常过滤器、请求 ID 中间件与声明式 `RateLimitGuard`
* **admin / cli / mcp:** 拆分后台 API 与运行时模块、强化编辑器/动态/发布/备份轮询竞态守卫与导出 HTML 净化；MCP 按域拆分工具并收紧上传与作用域边界，CLI 脱敏数据库密码、透传 SQL 错误并补充选项与单测

### 安全、运维与性能

* **ops / caddy:** all-in-one 入口支持按容器内存上限自动分档配置 PostgreSQL/Redis 内存参数（保留显式环境变量覆盖）；新增深层 `/api/health` 检查并在 Caddy 层阻断公网访问 `/api/health` 与 `/api/admin/caddy/ask`，统一剥离内部控制请求头，并将 `/feed.xml`、`/feed.json`、`/atom.xml`、`/rss/*` 代理至服务端受控开关
* **security:** 收紧流水线沙箱、私密站点门禁、管理端 RBAC、Webhook/SMTP/IPv6 SSRF 校验、自定义字体 CSS/XSS、Mermaid SVG 净化、加密文章搜索防泄漏与图片上传像素限制；备份恢复支持预恢复回滚快照与短租约锁
* **deps / ci:** 升级依赖（含 `next@16.5.3`）并修复 `@types/multer` v2 对齐；前台新增 `typecheck:strict`，扩展 `test:full` 与并行 CI 回归门禁

### [2.1.10](https://github.com/xxddccaa/vanblog/compare/v2.1.9...v2.1.10) (2026-12-23)

### 新功能与改进

* **sandbox / works:** 为 HTML 交互预览卡片与单页 HTML 作品新增暗黑模式背景自动注入与主题切换开关，补充前后台预览与主题令牌测试
* **share / og:** 分享海报（`SharePosterModal`）与动态 OG 图（`/og/post/[id]`、`/og/series/[slug]`）同步跟随当前站点激活主题配色，重构海报画布渲染与主题令牌提取
* **docs:** 新增 HTML 作品编写与本地验证标准化工作流文档（`docs/ai/skills/`）

### [2.1.9](https://github.com/xxddccaa/vanblog/compare/v2.1.8...v2.1.9) (2026-12-19)

### 性能优化与修复

* **website:** 去重 SSR `getPublicMeta` 请求并缓存 Markdown 处理器；拆分 Mermaid 主题工具并按需门控 `RenderedMarkdown` 导入；裁剪重复 RSC 正文载荷、解耦客户端 TOC 解析器并保留 `hasToc` 可见性与原生分隔符分享摘要
* **admin / server:** 按需懒加载 `DataManage`、`LogManage`、`NavManage` 标签页并解耦 Markdown 导出模块；移除图床、思维导图与文档页多余重型依赖；登录与找回密码页改用核心 Antd 组件替换 `ProForm`；精简 AI 标签响应载荷并修复新建文档弹窗回车提交与创建期间防误关

### [2.1.8](https://github.com/xxddccaa/vanblog/compare/v2.1.7...v2.1.8) (2026-12-15)

### 优化与修复

* **theme / style-engine / website / admin:** 统一暗黑模式纯白正文文字色值与层叠优先级，修复后台侧栏文字对比度并统一编辑器字重与正文排版样式

### [2.1.7](https://github.com/xxddccaa/vanblog/compare/v2.1.6...v2.1.7) (2026-12-15)

### 新功能

* **mcp:** 新增按 Token 权限作用域过滤 MCP 工具列表、工具注解元数据（annotations）以及站点分析统计工具

### 安全与修复

* **mcp / server / admin:** 收紧 `meta:write` Token 作用域边界并同步后台 Token 权限说明与安全文档；加固 MCP 日期（含 `0000-0099` 年份日历校验）、批量目标与草稿参数校验

### [2.1.6](https://github.com/xxddccaa/vanblog/compare/v2.1.5...v2.1.6) (2026-12-15)

### 新功能

* **style-engine / admin:** 新增语义化 Markdown 正文排版令牌（`markdown-tokens.css`）与 `obsidian-prism` 风格预设；收紧正文对比度校验、保留传统引用与表格样式并对齐后台风格工作台预设卡片高度

### 优化与修复

* **server:** 修复回退分页与计数前未过滤私有分类的问题，以及相关文章推荐中的私有片段泄露
* **website:** 移除时间线节点圆点并使时间线列表行与目录页对齐；无目录标题的 Markdown 文章保留右侧 TOC 栏位；统一正文与评论卡片水平内边距及相关文章片段布局；分享触发按钮改为纯图标并对齐上下篇 Emoji 标题

### [2.1.5](https://github.com/xxddccaa/vanblog/compare/v2.1.4...v2.1.5) (2026-12-15)

### 新功能

* **works / sandbox:** 新增隔离 HTML 沙盒运行器（`/sandbox/html-host`、`/sandbox/html-runner`）与严格 CSP 隔离；支持 Markdown `html-preview` 交互式卡片及单页 HTML 作品全栈能力（`/works` 作品画廊、后台 HTML 作品编辑器、封面/摘要元数据、起始模板、错误抽屉与脱敏/搜索隔离）
* **series:** 新增专栏合集全栈能力（`/series`、`/series/[slug]`、文内章节导航栏、统一公开可见性策略、Sitemap/备份/缓存标签联动与后台管理）
* **reactions / insights:** 新增文章匿名互动表态（`like` / `fire` / `idea` / `celebrate`，带序列化队列与来源校验）及后台欢迎页互动洞察统计
* **og / share:** 新增离线动态 OG 图（内置中文字体 `/og/post/[id]`、`/og/series/[slug]`）及分享海报弹窗（内置二维码生成）

### 优化与修复

* **website:** 统一全局字体平滑与排版字阶；目录/时间线列表收拢为单行卡片并支持行内标签渐隐展示；升级十项顶部菜单布局并移除冗余页头、文末提示与标签前缀
* **server / storage:** 新增 `vanblog_series`、`vanblog_series_items`、`vanblog_article_reactions` 表与 `search_content` 搜索字段自动迁移回填，更新全文三元组索引为 `idx_vanblog_*_search_content_trgm`

### [2.1.4](https://github.com/xxddccaa/vanblog/compare/v2.1.3...v2.1.4) (2026-12-14)

### 新功能

* **style-engine / admin:** 新增紫罗兰、猫布奇诺、玫瑰松木等 8 套前端风格预设与 16 套高对比配色，新增 8 套后台风格预设、16 套后台配色与 4 套代码高亮主题；首次进入后台默认收拢左侧边栏
* **mcp / server:** MCP 服务端新增 `hybrid_search_blog` 混合检索工具；文章详情页相关文章推荐升级为基于 `pgvector` 的向量语义召回

### 重构与修复

* **server:** 按业务领域拆分 `structured-data.service.ts` 与 `backup.provider.ts`；修复相关文章推荐的私有分类/文章过滤、长文向量召回截断与扩容查询失败回退逻辑
* **website:** 修复搜索弹窗页面抖动、`scrollbar-gutter` 重复补宽左移及叠加弹层锁滚残留；移除首页冗余提示文案及标签页标签前的 `#` 号
* **admin:** 统一编辑器编辑区与预览区字号并修复分栏预览区过窄；禁用 ProLayout 默认 `lg` 断点避免首屏侧栏闪烁展开；修复窄屏筛选溢出与新增代码主题对比度

### [2.1.3](https://github.com/xxddccaa/vanblog/compare/v2.1.2...v2.1.3) (2026-12-14)

### 新功能

* **search:** 基于 PostgreSQL 16 + `pgvector` + Node 22 原生中文预分词实现站内混合搜索（按 Markdown 章节切片、RRF 关键词与语义向量融合排序、前台命中高亮与小节锚点跳转、后台语义检索配置与索引重建）
* **security / token:** 新增 API Token 权限分级（最小权限作用域、高风险接口隔离）与写操作审计日志面板
* **cache / stats:** 新增 Redis 统计缓冲（聚合阅读量与评论点赞后定时落库，降低高频写入压力）
* **style-engine / ui:** 抽取 `@vanblog/style-engine` 统一前后台设计令牌、调色盘、版式与代码主题编译器，后台新增实景预览工作台与浮动壳层
* **editor / content:** 新增文章修订历史、差异对比与一键恢复，草稿定时发布调度，原生 `mind-elixir` 思维导图编辑器，以及零依赖 stdio MCP 服务端（`@vanblog/mcp`）

### 安全与修复

* **security:** 收紧未授权公开接口并默认关闭公开 RSS 路由，强化服务端全站隐私拦截、登录失败限流与出站 AI 请求 SSRF 校验
* **ui / fix:** 修复后台文章和草稿列表更多操作按钮悬停底色与对齐、平板导航换行、暗黑模式容器背景与主题切换闪烁等问题
* **docker:** 修复 `all-in-one` 镜像在 Alpine 3.23 下编译 `pgvector` 时显式指定 PostgreSQL 16 `pg_config`，避免误匹配 PG 18 头文件路径

### [2.1.2](https://github.com/xxddccaa/vanblog/compare/v2.1.1...v2.1.2) (2026-11-27)

### 功能与体验

* **admin:** 后台侧边栏宽度按菜单内容自适应，文章编辑页收窄正文两侧留白，提升可用编辑区宽度

### 结构整理与重构

* **server:** 从 `BackupController` 抽离 `BackupProvider` 与负载规范化模块，消除全仓唯一 `controller → storage` 越层依赖
* **server:** 从 `SettingProvider`、`StructuredDataService`、`ArticleProvider` 拆出动画代码生成器、schema DDL、行映射、SQL 构造、评论存储仓储与文章 ID 维护辅助模块，并补齐单元测试
* **server / website / admin:** 合并 `checkTrue` 到 `isTrue`，将单域工具文件内聚回所属业务模块，拆分后台 Social 图标管理子组件并清理零引用死代码与旧路由模块
* **repo:** 清理根目录孤儿文件、破损 gitlink、废弃旧版单镜像配置、旧上游脚本及旧版 VuePress 文档站残余；将变体 Compose 编排与发布环境模板统一收拢至 `deploy/`，核心说明文档收拢至 `docs/`，补齐 `docker compose config` 路径解析断言
* **docker:** 收紧 `all-in-one` 构建忽略规则，排除本地凭据、日志与非构建目录

### [1.9.1](https://github.com/xxddccaa/vanblog/compare/v1.9.0...v1.9.1) (2026-11-17)

### 安全修复

* **server:** 登录请求缺少 User-Agent 时不再导致进程退出（all-in-one 下整个容器会重启）；未处理的 Promise 拒绝改为记录日志
* **server:** body-parser 升级到 2.4.0，修复压缩请求体尾部多余字节导致进程退出的问题（GHSA-27r3-jxmh-p828）
* **server:** 「全站隐私」改为服务端强制：未登录访客无法获取页面、公开接口、RSS、sitemap、搜索索引与自定义页面，私有模式响应禁止 CDN 缓存，开启时自动清理 Cloudflare 缓存
* **server:** 登录失败次数限制默认开启并改为原子计数，另加常开的兜底限额；IPv6 按 /64 归并计数；不存在的用户名与错误密码耗时一致
* **server:** 加密文章解锁按真实文章计数，`02`、`002` 等 ID 别名不再绕过次数限制
* **caddy:** 访问日志不再记录 `Token`、`X-Debug-Super-Token` 等凭证请求头及 URL 中的 `token` 参数
* **admin:** 登录后的跳转只允许本站地址
## [1.9.0](https://github.com/xxddccaa/vanblog/compare/v1.8.8...v1.9.0) (2026-11-16)

### 新功能

* **public-mask:** 新增前台屏蔽：自定义关键词/正则与内置 Token、私钥、JWT、URL 凭据、认证头、密码赋值、邮箱、公网 IP 检测，覆盖全部公开接口、页面、搜索、RSS、sitemap、自定义页面与静态文本文件，后台保持原文
* **admin:** 系统设置新增「前台屏蔽」页面，支持试一试预览与全站命中扫描
* **scripts:** 新增 `pnpm audit:public-mask` 匿名审计脚本

### 安全修复

* **server:** 公开分类文章列表不再返回文章正文与访问密码，公开接口统一剔除 `password` 字段
* **server:** `/static` 改为白名单目录，旧备份、导出与临时目录返回 404；图片导出改为登录后下载
* **rss:** 私密分类下的文章在 RSS 中显示为已加密
* **server:** 公开缓存路径判断忽略大小写，带 `If-None-Match` 时不再按修改时间返回 304

### Bug 修复

* **build:** 修复思维导图构建覆盖源码入口

### [1.8.8](https://github.com/xxddccaa/vanblog/compare/v1.8.7...v1.8.8) (2026-10-02)

### Bug 修复

* **website:** 导航栏下滑隐藏时按自身高度整体移出，开启分类子菜单后分类栏不再滞留在页面顶部

### [1.8.7](https://github.com/xxddccaa/vanblog/compare/v1.8.6...v1.8.7) (2026-09-07)

### Bug 修复

* **website:** 统一 Markdown 内容样式加载，修复代码块换行、折叠按钮与暗色主题样式冲突
* **website:** 清理代码块、图片缩放和侧栏滚动监听，修复页面切换后的重复绑定与延迟初始化
* **diagrams:** 修复 Mermaid 与通用图表主题切换的异步竞争，补齐 WaveDrom SVG 序列化、皮肤和图形展开
* **diagrams:** 清理图表重试后的旧错误提示，保留 WaveDrom 连线箭头和端点
* **release:** 同步部署示例版本，并校验其与根包版本一致

### [1.8.6](https://github.com/xxddccaa/vanblog/compare/v1.8.5...v1.8.6) (2026-09-05)


### 🐛 Bug Fixes | Bug 修复

* **website:** 修复动态卡片继承 Markdown 主题底部画布留白的问题，并统一首页摘要与动态卡片的嵌入式 Markdown 样式


### [1.8.5](https://github.com/xxddccaa/vanblog/compare/v1.8.4...v1.8.5) (2026-09-01)


### ⚡ Performance | 性能优化

* **server:** 下推 record-store JSONB 查询、文章搜索和相关文章评分，减少全量扫描与正文大字段读取
* **website:** 首页、动态和友链改用服务端 Markdown，页面数据并行加载并收口客户端重型依赖
* **admin:** 编辑器、Emoji 与统计标签改为按需加载，系统日志改为增量 tail/cursor
* **build:** mind-map 资源内容哈希化，all-in-one 镜像依赖层可复用

### 🐛 Bug Fixes | Bug 修复

* **auth:** 登录失败限制正确使用自定义次数、窗口和 TTL
* **storage:** 修复兼容查询不安全 OR 回退的 PostgreSQL 参数错位
* **admin:** 修复文章查询中特殊字符污染 URL 参数
* **release:** Docker Hub 继续使用宿主机代理时可清空构建容器代理，避免 loopback 代理导致包管理器断连

### [1.8.4](https://github.com/xxddccaa/vanblog/compare/v1.8.3...v1.8.4) (2026-08-31)


### 🐛 Bug Fixes | Bug 修复

* **markdown:** 新增 AgentObservatory 风格 Vanblog Plain 主题，修复暗色预览文字颜色、主题装饰残留和卡片底部空白

### [1.8.3](https://github.com/xxddccaa/vanblog/compare/v1.8.2...v1.8.3) (2026-08-27)


### 🐛 Bug Fixes | Bug 修复

* **markdown:** 统一支持 `\(...\)` / `\[...\]` 数学公式并保留公式后正文
* **deploy:** 修复 Docker 代理环境下健康检查和容器内部通信失败
* **docs:** 补充独立 all-in-one 测试环境的宿主机产物快速验证流程

### [1.8.2](https://github.com/xxddccaa/vanblog/compare/v1.8.1...v1.8.2) (2026-08-25)


### 🐛 Bug Fixes | Bug 修复

* **markdown:** 修复列表预览缩进与表格布局 ([128dc22](https://github.com/xxddccaa/vanblog/commit/128dc22cb4a3e211f3d547fb41561f53bd4752b7))

### [1.8.1](https://github.com/xxddccaa/vanblog/compare/v1.8.0...v1.8.1) (2026-08-12)


### 🐛 Bug Fixes | Bug 修复

* **website:** 修复 Markdown 主题首屏闪屏和样式残留 ([e9db49d](https://github.com/xxddccaa/vanblog/commit/e9db49dfe0eec71a031489d3f9781306dc634d41))
