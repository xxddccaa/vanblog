# VanBlog 系统架构总览

> 交互式架构图（独立离线 HTML，支持双击或浏览器直接打开）：[`docs/architecture/diagram.html`](./diagram.html)

VanBlog 是一个基于 `Node.js 22.22.2` + `pnpm 10.33.0` 的 Monorepo 个人博客系统，采用「6 服务拆分架构（默认生产形态）」或「单镜像 `all-in-one`（单机极简运维）」，内置原生评论系统与零外部依赖的 stdio MCP Server。

---

## 1. 服务拓扑与网络边界

```mermaid
flowchart LR
  Visitor["访客浏览器 / Cloudflare"] -->|HTTPS 443 / HTTP 80| Caddy["caddy (唯一公网入口)"]
  Agent["AI 客户端 / MCP / HTTP Skill"] -->|HTTPS + token 请求头| Caddy

  subgraph Internal["Docker 内网（严禁绑定宿主机 0.0.0.0）"]
    Caddy -->|/ 其余页面| Website["website:3001 (Next.js App Router)<br/>内部控制端口 :3011"]
    Caddy -->|/admin/*| Admin["admin:3002 (Umi 静态管理后台)"]
    Caddy -->|/api/* /static/* /sitemap.xml| Server["server:3000 (NestJS API)"]
    Website -->|SSR 内网取数 + x-vanblog-internal-token| Server
    Server -->|ISR 触发 + x-vanblog-isr-token| Website
    Server --> Postgres[("postgres:5432")]
    Server --> Redis[("redis:6379")]
  end

  Blocked["已封禁公网路径<br/>/swagger* · /feed.* · /atom.xml · /rss/*"] -.->|Caddy 直接 404| Caddy
```

### 服务清单与端口红线

| 服务 | 容器端口 | 职责 | 暴露规则 |
| --- | --- | --- | --- |
| `caddy` | `80` / `443` / `2019` | 唯一对外反向代理、TLS、安全响应头、凭证脱敏、拦截内部请求头 | 仅 `80` / `443` 对外；Admin API `2019` 仅限内网 |
| `server` | `3000` | NestJS API、分级 Token 鉴权、Public API Guard、原生评论、图床、Pipeline 沙箱、ISR 触发 | 经 Caddy `/api/*` 暴露；`/swagger*` 仅容器内直连 `server:3000/swagger` 可见 |
| `website` | `3001` / `3011` | Next.js 前台 SSR/ISR 站点（`3001`）与内部控制/重启端口（`3011`） | 前台经 Caddy 代理；`3011` 仅供 `server` 内网调用 |
| `admin` | `3002` | Umi + Ant Design Pro 管理后台（固定构建在 `/admin/` 子路径） | 仅经 Caddy `/admin*` 访问 |
| `postgres` | `5432` | 主业务数据库（文章、草稿、评论、设置、API Token、Pipeline 等） | **严格内网，禁止宿主端口映射** |
| `redis` | `6379` | 缓存与运行态存储 | **严格内网，禁止宿主端口映射** |

---

## 2. Caddy 网关路由表

源文件：[`docker/caddy/Caddyfile`](../../docker/caddy/Caddyfile)

| 路径匹配 | 上游处理 | 关键安全行为 |
| --- | --- | --- |
| `/api/*` | `reverse_proxy server:3000` | 删除外部伪造的 `X-Vanblog-Internal-Token`、`X-Vanblog-Isr-Token`；访问日志脱敏 `Token`、`?token=` 等凭证 |
| `/static/*`、`/c/*`、`/custom/*` | `reverse_proxy server:3000` | 白名单静态资源、自定义页面与自定义静态目录 |
| `/favicon*` | 重写为 `/static/img/favicon*` → `server:3000` | 站点图标统一由后端图床/静态目录托管 |
| `/sitemap.xml` | 重写为 `/sitemap/sitemap.xml` → `server:3000` | 默认开启供搜索引擎索引 |
| `/swagger*` | 直接返回 `404 Not Found` | 公网不可探测 API 文档 |
| `/feed.json`、`/feed.xml`、`/atom.xml`、`/rss/*` | 直接返回 `404 Not Found` | 配合 Server `createPublicRssGuard()` 双层默认关闭 |
| `/admin` | `308` 永久重定向至 `/admin/` | 保证 Umi 子路径与相对资源正常解析 |
| `/admin*` | 静态资源直出或重写 `/admin/` → `admin:3002` | 单页应用路由兜底至 `/admin/` |
| 其余全部路径 | `reverse_proxy website:3001` | Next.js SSR / ISR 渲染前台页面 |

---

## 3. Monorepo 工作区包地图

| 包路径 | 包名 | 技术栈 | 核心职责 |
| --- | --- | --- | --- |
| `packages/server` | `@vanblog/server` | NestJS + PostgreSQL + Redis | 业务 API、认证与 `AccessGuard`、Public API Guard、原生评论、ISR 调度、Cloudflare 缓存刷新、Pipeline 沙箱 |
| `packages/website` | `@vanblog/theme-default` | Next.js App Router + React | 前台阅读页、私密站门禁（`proxy.ts`）、主题样式消费、评论交互与搜索页 |
| `packages/admin` | `@vanblog/admin` | Umi + Ant Design Pro | `/admin/` 管理后台（文章/草稿/动态/评论/图床/风格工作台/流水线/系统设置/Token 管理） |
| `packages/mcp` | `@vanblog/mcp` | Node.js 22 零依赖 ESM | 面向 AI 客户端的 stdio JSON-RPC 2.0 MCP Server（暴露安全内容与评论工具，排除高危系统接口） |
| `packages/style-engine` | `@vanblog/style-engine` | TypeScript | 主题配色、表面、密度、字阶、布局 token 编译器（`compileStyleConfig`），供前后台共享 |
| `packages/cli` | `vanblog-cli` | Node.js | 数据库与运维辅助脚本工具 |

---

## 4. 延伸阅读

- **核心数据流与鉴权时序**：[`docs/architecture/data-and-flows.md`](./data-and-flows.md)
- **安全边界与分级 Token 矩阵**：[`docs/architecture/security.md`](./security.md)
- **交互式架构图（浏览器打开）**：[`docs/architecture/diagram.html`](./diagram.html)
- **AI 管控接入与 Skills**：[`docs/ai/README.md`](../ai/README.md)
- **后台子系统知识库（含流水线规划）**：[`docs/knowledge/README.md`](../knowledge/README.md)
