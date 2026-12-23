# VanBlog

VanBlog 是一个独立维护的现代个人博客系统（当前基线版本 `v2.1.10`），基于 `Node.js 22.22.2` + `pnpm 10.33.0` 的 Monorepo 架构构建：后端采用 NestJS + PostgreSQL + Redis（内置原生评论），前台采用 Next.js App Router（支持服务端渲染与 ISR 增量更新），后台采用 Umi + Ant Design Pro（固定服务于 `/admin/` 子路径），默认通过 Caddy 对外统一反向代理。

- 独立维护仓库：<https://github.com/xxddccaa/vanblog>
- 线上实例参考：<https://www.dong-blog.fun/>
- 镜像仓库约定：`kevinchina/deeplearning`（支持标准多镜像与单镜像 all-in-one）

---

## 核心服务拓扑

| 服务 | 端口 | 职责 |
| --- | --- | --- |
| `caddy` | `80` / `443` | 唯一对外入口，路由 `/`、`/admin/`、`/api/` 等并执行安全头与内部凭证清洗 |
| `server` | `3000` | NestJS API、原生评论、搜索索引、图床、安全拦截与分级 Token 鉴权 |
| `website` | `3001` / `3011` | Next.js 前台阅读站点（内置多种排版与代码块主题）及内部 ISR 控制端点 |
| `admin` | `3002` | Umi 后台静态产物（固定服务于 `/admin/`） |
| `postgres` | `5432` | 主业务数据库，仅限内网访问 |
| `redis` | `6379` | 缓存与任务状态，仅限内网访问 |

---

## 部署方式速览

推荐在生产环境使用拆分多镜像或锁版镜像；单机少运维对象场景可选用同源的非 AI 单镜像 `vanblog-all-in-one`（不再退回旧版 `vanblog-latest` 遗留方案）。

| 场景 | 推荐编排文件 | 适用说明 |
| --- | --- | --- |
| 源码本地联调 | `docker-compose.yml` | 直接从当前仓库源码构建并启动全套 6 个服务 |
| latest 快速部署 | `deploy/docker-compose.latest.yml` + `.env` | 拉取最新 4 个核心镜像，快速拉起拆分栈 |
| latest 单镜像 | `deploy/docker-compose.all-in-one.latest.yml` | 单容器整合全部主栈与 Postgres/Redis，适合单机极简运维 |
| 锁版正式部署 | `deploy/docker-compose.image.yml` + `deploy/.env.release.example` | 生产推荐；支持精确版本锁定与回滚审计 |
| 锁版单镜像 | `deploy/docker-compose.all-in-one.image.yml` + `deploy/.env.release.example` | 需要单镜像版本锁定时使用 |
| 无容器本地开发 | `pnpm native:dev:up` | 直接在本机拉起 Postgres/Redis/Caddy 与前后端，无需 Docker |

### 快速部署（拆分栈 vs 单镜像）

**方式 A：拆分栈 latest 快速拉起**

```bash
printf 'POSTGRES_PASSWORD=%s\nREDIS_PASSWORD=%s\n' \
  "$(openssl rand -hex 32)" "$(openssl rand -hex 32)" > .env
docker compose --project-directory . -f deploy/docker-compose.latest.yml pull
docker compose --project-directory . -f deploy/docker-compose.latest.yml up -d
```

**方式 B：单镜像 all-in-one 一键部署**

```bash
mkdir -p /srv/vanblog && cd /srv/vanblog
curl -fsSL -o docker-compose.all-in-one.latest.yml \
  https://raw.githubusercontent.com/xxddccaa/vanblog/master/deploy/docker-compose.all-in-one.latest.yml
printf 'VANBLOG_HTTP_PORT=8019\n' > .env
docker compose -f docker-compose.all-in-one.latest.yml pull
docker compose -f docker-compose.all-in-one.latest.yml up -d
```

首次启动完成后访问：

- **后台初始化**：`http://<你的域名或 IP>/admin/init`（及后台首页 `/admin`）
- **版本锁定发布**：复制 `deploy/.env.release.example` 为 `.env`，修改 `EMAIL`、`VANBLOG_DOCKER_REPO`、`VANBLOG_RELEASE_SUFFIX`、`POSTGRES_PASSWORD`、`REDIS_PASSWORD` 后使用 `deploy/docker-compose.image.yml` 启动。
- **共享密钥兼容**：`VANBLOG_SHARED_SECRET` 留空时会自动生成并写入 `log/vanblog-shared.secret`；从旧版本升级时仍兼容读取环境变量 `WALINE_JWT_TOKEN` 与旧文件 `log/waline.jwt`。

更多细节、升级备份与环境变量说明见 [`docs/ops/deploy.md`](./docs/ops/deploy.md)。

---

## 安全默认值与 AI 管控集成

- **安全收口（详见 [`docs/architecture/security.md`](./docs/architecture/security.md)）**：
  - `/api/public/article`、`/api/public/article/:id`、`/api/public/meta`、`/api/public/archive/*` 等原始数据接口**默认仅限 Next.js 内部 SSR（携带 `x-vanblog-internal-token`）与已登录管理员访问**，外部匿名请求直接返回 `404`，同时 Caddy 会剥离外部伪造的内部请求头并对凭证日志脱敏；浏览器正常阅读所需的评论、搜索、互动统计与解锁接口仍保持可用。
  - `/feed.json`、`/feed.xml`、`/atom.xml` 与 `/rss/*` 默认在 Caddy 与 Server 双层返回 `404`；`/sitemap.xml` 默认保留。
  - 后台颁发的 API Token 支持按作用域最小授权（默认包含 `content:read`、`content:write`、`media:upload`、`comment:moderate`，默认不授予 `admin:full`），且仅存 SHA-256 哈希。
- **零依赖 AI MCP Server 与 Skills（详见 [`docs/ai/README.md`](./docs/ai/README.md) 与 [`docs/ai/mcp.md`](./docs/ai/mcp.md)）**：
  - 仓库提供独立的 `packages/mcp`（`vanblog-mcp`），通过 Node.js 22 原生 stdio JSON-RPC 2.0 暴露安全的内容与评论管理工具（完整清单见 [`docs/ai/mcp.md`](./docs/ai/mcp.md)），配合分级 API Token 使用，不注册任何备份清库或系统配置高危工具。

---

## 本地开发与常用命令

```bash
# 安装依赖
pnpm install

# 无容器本地全栈开发（自动拉起本机 Postgres/Redis/Caddy + 前后台 + 初始化 18080 入口）
pnpm native:dev:up
pnpm dev:seed               # 写入中英文示例数据，默认本地管理员账号 admin / admin123
pnpm native:dev:status
pnpm native:dev:down

# 混合宿主机开发（Docker Postgres/Redis + 本机热更新 Node 服务，入口 18080）
pnpm host:dev:up
pnpm host:dev:down

# 构建与测试
pnpm build
pnpm --filter @vanblog/server test
pnpm test:mcp
pnpm test:deploy
pnpm test:blog-flow
pnpm test:full
```

---

## 镜像发布约定

- 4 个核心镜像通过 `pnpm release:images` / `pnpm release:publish` 发布至 `kevinchina/deeplearning:vanblog-<service>-vX.Y.Z-<image-id>`（`caddy`、`server`、`website`、`admin`）。
- all-in-one 单镜像通过 `pnpm release:all-in-one:publish` 发布 `vanblog-all-in-one-vX.Y.Z-<image-id>`、`vanblog-all-in-one-vX.Y.Z` 与 `vanblog-all-in-one-latest`。

---

## 文档索引

完整导航与按任务路由表见 [`docs/README.md`](./docs/README.md)（`docs/` 根目录仅保留 `README.md` 与 `CHANGELOG.md`，其余文档按受众分层收拢）。

| 文档 | 内容 |
| --- | --- |
| [`docs/README.md`](./docs/README.md) | 文档总导航与「按意图查文档」路由表 |
| [`docs/architecture/overview.md`](./docs/architecture/overview.md) | 系统架构总览：6 服务拓扑、Caddy 路由表与 Monorepo 包职责 |
| [`docs/architecture/data-and-flows.md`](./docs/architecture/data-and-flows.md) | 核心数据流：内容发布/ISR 刷新、SSR 内网隔离、私密站与 AI 鉴权链 |
| [`docs/architecture/security.md`](./docs/architecture/security.md) | 安全架构说明：公开接口内网化、RSS 默认关闭、分级 API Token 与日志脱敏 |
| [`docs/architecture/diagram.html`](./docs/architecture/diagram.html) | 离线交互式 HTML 架构图（支持 4 个视图切换与节点详情查看） |
| [`docs/ai/README.md`](./docs/ai/README.md) | AI 管控博客总览：MCP 与 HTTP Skill 选择、Token 最小授权建议 |
| [`docs/ai/mcp.md`](./docs/ai/mcp.md) | 内置 stdio MCP Server 接入指南、配置示例与安全工具清单 |
| [`docs/ai/skills/vanblog-publish-article/SKILL.md`](./docs/ai/skills/vanblog-publish-article/SKILL.md) | 标准化文章发布 HTTP API Skill（含 YAML frontmatter） |
| [`docs/knowledge/README.md`](./docs/knowledge/README.md) | 后台子系统知识库（协作者、图床、私密文档、自定义页、脱敏遮罩、备份、评论、风格、流水线与混合搜索共 10 篇） |
| [`docs/knowledge/pipeline.md`](./docs/knowledge/pipeline.md) | 后台流水线（Pipeline）事件机制、沙箱限制与下阶段 AI 接入方案 |
| [`docs/ops/deploy.md`](./docs/ops/deploy.md) | 生产部署指南：拆分多镜像 / all-in-one / HTTPS / 环境变量与备份迁移 |
| [`docs/ops/release.md`](./docs/ops/release.md) | 镜像构建、多/单镜像发版流程与回滚手册 |
| [`docs/ops/cloudflare/README.md`](./docs/ops/cloudflare/README.md) | Cloudflare 边缘缓存规则与 URL 规范化 Worker 说明 |
| [`docs/dev/local-dev.md`](./docs/dev/local-dev.md) | 本地开发调试总览（无容器 `native:dev` / 混合 `host:dev` / Docker 调试） |
| [`docs/dev/test-env-8020.md`](./docs/dev/test-env-8020.md) | 独立 all-in-one 挂载测试环境（8020）速查、原理与 `debug-token` |
| [`docs/CHANGELOG.md`](./docs/CHANGELOG.md) | 版本变更记录 |
