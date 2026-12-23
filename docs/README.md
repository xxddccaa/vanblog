# VanBlog 文档总索引

> 目录规则：`docs/` 根目录只保留本索引文件（`README.md`）与变更记录（`CHANGELOG.md`）；其余文档严格收拢在 `architecture/`、`ai/`、`knowledge/`、`ops/`、`dev/` 五个子目录，严禁在根目录新增散落文件。

---

## 按意图快速路由（AI & 人工入口）

| 你的目标 | 先看哪篇 |
| --- | --- |
| 理解全站服务拓扑、路由、包职责（含可点击架构图） | [`architecture/overview.md`](./architecture/overview.md) · [`architecture/diagram.html`](./architecture/diagram.html) |
| 了解内容写入、ISR 刷新、Public API Guard 与 AI 鉴权链路 | [`architecture/data-and-flows.md`](./architecture/data-and-flows.md) |
| 查看安全基线、内网隔离与分级 API Token 矩阵 | [`architecture/security.md`](./architecture/security.md) |
| 让 AI 通过 MCP 写作、传图、审评论 | [`ai/README.md`](./ai/README.md) → [`ai/mcp.md`](./ai/mcp.md) |
| 让 AI 通过 HTTP API / Skill 发布文章 | [`ai/skills/vanblog-publish-article/SKILL.md`](./ai/skills/vanblog-publish-article/SKILL.md) |
| 了解后台各功能与偏门子系统（协作者/图床/私密文档/自定义页/脱敏/备份/评论/风格/流水线） | [`knowledge/README.md`](./knowledge/README.md) |
| 服务器生产部署（拆分栈 / all-in-one / HTTPS / 备份） | [`ops/deploy.md`](./ops/deploy.md) |
| 构建与发布 Docker 镜像、回滚操作 | [`ops/release.md`](./ops/release.md) |
| 配置 Cloudflare 边缘缓存与 URL 归一化 Worker | [`ops/cloudflare/README.md`](./ops/cloudflare/README.md) |
| 本地 `18080` 无容器 / 混合开发调试 | [`dev/local-dev.md`](./dev/local-dev.md) |
| 本机 `8020` 独立测试环境挂载联调与 `debug-token` | [`dev/test-env-8020.md`](./dev/test-env-8020.md) |

---

## 目录结构说明

### `architecture/` — 系统架构与安全模型
- [`architecture/overview.md`](./architecture/overview.md)：6 服务拓扑、端口暴露红线、Caddy 网关路由与 Monorepo 6 个 workspace 包职责
- [`architecture/data-and-flows.md`](./architecture/data-and-flows.md)：文章发布/ISR 链、SSR 内网隔离链、私密站门禁、AI 鉴权流（含 Mermaid 时序/流程图）
- [`architecture/security.md`](./architecture/security.md)：Public API Guard、RSS 双层默认关闭、分级 API Token 作用域与安全基线
- [`architecture/diagram.html`](./architecture/diagram.html)：零外部依赖的离线交互式 HTML 架构图（支持 4 个视图切换与节点详情检查）

### `ai/` — AI 管控博客（MCP 与 Skills）
- [`ai/README.md`](./ai/README.md)：MCP vs HTTP Skill 选择指南、最小权限 Token 配置、Skills 清单
- [`ai/mcp.md`](./ai/mcp.md)：内置零依赖 stdio MCP Server（`packages/mcp`）接入示例、工具清单与 `vanblog://docs/...` 文档资源
- [`ai/skills/vanblog-publish-article/SKILL.md`](./ai/skills/vanblog-publish-article/SKILL.md)：标准化文章发布 HTTP API Skill（带 YAML frontmatter）
- [`ai/skills/vanblog-comment-patrol/SKILL.md`](./ai/skills/vanblog-comment-patrol/SKILL.md)：每日评论巡检、垃圾识别、回复草案与批量审核 Skill
- [`ai/skills/vanblog-pipeline-author/SKILL.md`](./ai/skills/vanblog-pipeline-author/SKILL.md)：流水线 12 事件与沙箱禁用硬约束脚本编写 Skill
- [`ai/skills/vanblog-article-maintenance/SKILL.md`](./ai/skills/vanblog-article-maintenance/SKILL.md)：存量文章标签统一、图床死链/孤儿图、摘要与 `pathname` 批量巡检 Skill
- [`ai/skills/vanblog-html-work-author/SKILL.md`](./ai/skills/vanblog-html-work-author/SKILL.md)：单页 HTML 作品与 `html-preview` 代码块编写、沙箱 CSP 及暗色注入排查 Skill
- [`ai/skills/vanblog-local-verify/SKILL.md`](./ai/skills/vanblog-local-verify/SKILL.md)：本机 `18080`/`8020` 环境识别、防卡死 `vitest run`、构建与验活 Skill

### `knowledge/` — 后台子系统知识库（10 篇全覆盖）
- [`knowledge/README.md`](./knowledge/README.md)：AI 读取顺序、L1/L2/L3 三层风险模型、标准文档模板与子系统总览
- [`knowledge/pipeline.md`](./knowledge/pipeline.md)：后台流水线（Pipeline）12 个系统事件、沙箱禁用项与下阶段 AI 接入方案
- [`knowledge/collaborator.md`](./knowledge/collaborator.md)：协作者 11 项权限码、关联路由映射与修改协作者导致全员掉线机制
- [`knowledge/media-and-storage.md`](./knowledge/media-and-storage.md)：本地/PicGo 图床、WebP 压缩、双保险水印、MD5 去重与外链扫描
- [`knowledge/documents-and-mindmap.md`](./knowledge/documents-and-mindmap.md)：树形私密文档库（可走 `content:read/write` HTTP API）与 MindElixir 思维导图
- [`knowledge/custom-pages.md`](./knowledge/custom-pages.md)：`/c/*` 与 `/custom/*` 静态页托管及 Caddy CSP 对内联脚本的拦截坑点
- [`knowledge/public-mask-and-privacy.md`](./knowledge/public-mask-and-privacy.md)：公开内容脱敏遮罩 8 大内置检测器、`preview/scan` 流程与全站隐私/加密文章对比
- [`knowledge/backup-and-migration.md`](./knowledge/backup-and-migration.md)：全站导出/异步导入、备份加密密钥、阿里云盘定时同步与旧版迁移
- [`knowledge/comments-and-ai-tagging.md`](./knowledge/comments-and-ai-tagging.md)：原生评论审核/通知与内置 AI 打标（对比外部 AI 走 MCP）
- [`knowledge/style-and-customization.md`](./knowledge/style-and-customization.md)：风格工作台、ISR（含 `PUT /api/admin/isr` 重启前台坑）、自定义注入、字体、导航工具箱与音乐
- [`knowledge/search.md`](./knowledge/search.md)：基于 PG 16 + `pgvector` + Node 22 中文预分词与 Redis 缓存的混合检索机制与安全隔离

### `ops/` — 生产部署、发版与 CDN
- [`ops/deploy.md`](./ops/deploy.md)：生产部署矩阵、多镜像 / 单镜像 / HTTPS / 环境变量与迁移备份
- [`ops/release.md`](./ops/release.md)：镜像命名规范、拆分栈与 all-in-one 发布流程及回滚手册
- [`ops/cloudflare/README.md`](./ops/cloudflare/README.md)：Cloudflare 边缘缓存规则说明，配套 [`cache-rules.example.json`](./ops/cloudflare/cache-rules.example.json) 与 [`worker-cache-normalize.js`](./ops/cloudflare/worker-cache-normalize.js)

### `dev/` — 本地开发与测试环境
- [`dev/local-dev.md`](./dev/local-dev.md)：`native:dev`、`host:dev` 与 Docker `18080` 本地调试工作流
- [`dev/test-env-8020.md`](./dev/test-env-8020.md)：独立 `test-env-vanblog`（`8020`）产物挂载速查、原理与 `debug-token` 指南

### 根目录变更日志
- [`CHANGELOG.md`](./CHANGELOG.md)：版本变更记录（由根目录 `package.json` 的 `standard-version` 自动维护）
