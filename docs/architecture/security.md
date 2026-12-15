# 安全架构与默认策略

本文说明 VanBlog 当前内置的安全边界、默认关闭的对外暴露面，以及分级 API Token 与网络隔离约定。

## 1. 安全边界概览

| 保护层 | 默认行为 | 控制方式 |
| --- | --- | --- |
| 公开原始数据接口 (`/api/public/*`) | 仅限内部 SSR 与已登录管理员调用，外部匿名访问返回 `404` | `VANBLOG_PUBLIC_API_INTERNAL_ONLY`（未设置时在非 `NODE_ENV=development` 或存在共享密钥时默认启用；设为 `false` 关闭，`true` 强制开启） |
| RSS / Atom / Feed (`/*`) | 在 Caddy 与 Server 双层默认返回 `404` | `VANBLOG_PUBLIC_RSS_ENABLED`（默认 `false`）+ Caddy 路由 |
| `/sitemap.xml` 与 `/sitemap/*` | 保持开启，仅暴露站点索引供搜索引擎抓取 | Caddy `/sitemap.xml` + Server `/sitemap/*` |
| API 文档 (`/swagger*`) | 公网入口固定返回 `404` | Caddy `handle /swagger* { respond "Not Found" 404 }` |
| 后台 API Token | 强制作用域最小权限、SHA-256 哈希落盘、90 天过期 | `/admin` → 系统设置 → Token 管理 |
| 内置数据库与控制端口 | `postgres:5432`、`redis:6379`、`caddy:2019` 禁止绑定 `0.0.0.0` | Docker Compose + Caddy 配置 |
| 全站隐私模式 | 匿名访客仅可访问登录与媒体接口，关闭公开索引缓存 | 后台站点设置 `privateSite` + `CDN` `no-store` |

---

## 2. 公开数据接口内网化（Public API Guard）

在未显式设为 `false` 且满足启用条件时（设置了 `VANBLOG_PUBLIC_API_INTERNAL_ONLY=true`，或 `NODE_ENV !== 'development'`，或已配置共享内部密钥），Server 会在 Express 中间件层拦截外部对原始公开数据接口的抓取，防止批量拖库与原始 Markdown 正文导出：

- **默认返回 `404` 的只读原始接口**：
  - `GET /api/public/article`（文章列表）
  - `GET /api/public/article/:id`（单篇完整 Markdown 正文）
  - `GET /api/public/meta`（站点全量配置元数据）
  - `GET /api/public/customPage`、`GET /api/public/customPage/all`
  - `GET /api/public/timeline`、`GET /api/public/timeline/summary`
  - `GET /api/public/category`、`GET /api/public/category/summary`
  - `GET /api/public/archive/*`、`GET /api/public/tag/*`、`GET /api/public/tag-articles/*`、`GET /api/public/tags/all`、`GET /api/public/tags/hot`
  - `GET /api/public/nav/admin-data`
- **保留给浏览器交互使用的公开接口**：
  - 站点基础态与隐私门控：`GET /api/public/site-info`、`GET /api/public/site-stats`、`GET /api/public/private-site/access`、`POST /api/public/verify-admin-token`
  - 文章页局部互动与解锁：`POST /api/public/article/:id`（加密文章密码解锁）、`POST /api/public/article/:id/admin`、`GET /api/public/article/:id/{engagement,fragments,nav}`、`GET /api/public/article/viewer/:id`、`GET/POST /api/public/viewer`
  - 搜索、动态分页与手风琴目录：`GET /api/public/search`（不返回正文 `content`）、`GET /api/public/tags/paginated`、`GET /api/public/timeline/:year/articles`、`GET /api/public/category/:name/articles`、`GET /api/public/moment`
  - 评论、音乐与图标资源：`/api/public/comment*`、`/api/public/nav/data`、`/api/public/icon*`、`/api/public/music/{setting,list}`

### 内部 SSR 鉴权与防伪造

1. Next.js SSR 服务端取数时，通过 `packages/website/utils/loadConfig.ts` 自动附带请求头 `x-vanblog-internal-token`（值为容器间共享密钥 `VANBLOG_SHARED_SECRET`，也兼容 `VANBLOG_ISR_TOKEN` 与旧变量 `WALINE_JWT_TOKEN`）。
2. Server 使用时间恒定比对（`timingSafeEqual`）验证 `x-vanblog-internal-token`；合法的管理员会话 Token 也可直接放行。
3. **网关清洗与日志脱敏**：Caddy 在 `handle /api/*` 转发上游前会强制删除外部客户端携带的 `X-Vanblog-Internal-Token` 与 `X-Vanblog-Isr-Token`，并在 JSON 访问日志中删除 `Token`、`X-Debug-Super-Token`、`X-Vanblog-Internal-Token` 等敏感请求头与 `?token=` 查询参数。

> 补充说明：
> - 多容器或跨主机部署时，务必确保 `server` 与 `website` 共享同一个 `VANBLOG_SHARED_SECRET`（标准 Compose 通过共同挂载 `${VANBLOG_LOG_DIR}:/var/log` 自动同步）；生产自部署裸进程仍建议显式设置 `NODE_ENV=production`。仅当 `NODE_ENV=development` 且未配置任何共享内部密钥时（如独立运行 `pnpm dev:server` 本地联调且未设 `VANBLOG_PUBLIC_API_INTERNAL_ONLY=true`），守卫才会自动跳过。
> - 如某些外部脚本确实需要匿名调用原始 `/api/public/*` JSON，可在环境变量显式设置 `VANBLOG_PUBLIC_API_INTERNAL_ONLY=false`，但不建议对公网开启。

---

## 3. 默认关闭 RSS / Atom / Feed 订阅输出

默认策略下，`/feed.json`、`/feed.xml`、`/atom.xml` 与 `/rss/*` 会同时被两层拦截并返回 `404`：

1. Caddy 网关层对上述 4 组路径直接 `respond "Not Found" 404`。
2. Server 在 `/rss` 静态挂载前通过 `createPublicRssGuard()` 返回 `404`（仅当 `VANBLOG_PUBLIC_RSS_ENABLED=true` 时放行）。
3. 搜索引擎站点地图 `/sitemap.xml`（重写到 `/sitemap/sitemap.xml`）默认保持开启。

若你确定需要恢复 RSS 订阅，请同时设置环境变量 `VANBLOG_PUBLIC_RSS_ENABLED=true`，并在所用 Caddyfile 中将 `/feed.json`、`/feed.xml`、`/atom.xml`、`/rss/*` 恢复为 `reverse_proxy` 到 `server:3000`（对于 `all-in-one` 单镜像，`/etc/caddy/Caddyfile` 已打入镜像内部，需要挂载自定义 Caddyfile 覆盖 `/etc/caddy/Caddyfile` 或重新构建镜像）。同时将后台站点设置「是否显示 RSS 按钮」设为「显示」。

---

## 4. 分级 API Token（Scoped API Tokens）

后台颁发的 API Token 仅在创建弹窗中明文展示一次，服务端数据库仅存储 `sha256:<digest>` 摘要，默认有效期 90 天，且通过 `AccessGuard` 强制执行作用域最小权限校验：

| 作用域 | 允许能力 | 默认勾选 |
| --- | --- | --- |
| `content:read` | 读取文章、草稿、动态、私密文档、分类、标签与基础站点元数据 | ✅ |
| `content:write` | 新建/修改/删除文章、草稿、动态与私密文档，发布草稿，以及无副作用发前脱敏预检（`POST /api/admin/setting/public-mask/preview`） | ✅ |
| `media:upload` | 上传图片与查看媒体列表 | ✅ |
| `comment:moderate` | 查看评论列表与统计、审核/批量处理/置顶/编辑/回复评论 | ✅ |
| `analytics:read` | 只读查看站点统计分析（`/api/admin/analysis`）与互动洞察（`/api/admin/welcome/insights`） | ❌ |
| `meta:write` | 管理分类、标签、只读站点元数据、导航菜单、友链、打赏与社交配置（`PUT /api/admin/meta/site` 需 `admin:full`） | ❌ |
| `pipeline:read` | 读取流水线列表、系统事件定义、脚本源码与 `runPipeline` 执行日志 | ❌ |
| `pipeline:draft` | 创建或更新禁用态（`enabled: false`）流水线草稿，禁止直接设为 `enabled: true` | ❌ |
| `nav:write` | 管理 `/nav` 导航工具箱分类与工具条目 | ❌ |
| `admin:full` | 全部后台接口（含备份导入、清库、改密、Token、系统设置与启用/触发流水线） | ❌ |

安全约束：

- 默认创建的 API Token **无法**访问 `/api/admin/backup*`、`/api/admin/auto-backup*`、`/api/admin/token`（列表与创建/删除）、`/api/admin/auth*`、`/api/admin/collaborator*`、`/api/admin/setting*`（仅 `POST /api/admin/setting/public-mask/preview` 对 `content:write` 脱敏放行）、`/api/admin/caddy*`、`/api/admin/pipeline` 启用/删除/触发接口、`/api/admin/log*`（仅 `event=runPipeline` 对 `pipeline:read` 放行）等高危管理接口。
- 任意有效的 API Token 始终可访问自检端点 `GET /api/admin/token/verify` 查看当前授予的作用域。
- 所有写操作 API Token 请求都会写入 `apiToken` 审计日志（可在 `/admin` → 日志管理 → Token 审计 查看）并节流更新该 Token 的最近使用时间 `lastUsedAt`。
- 旧版未记录 `scopes` 字段的历史 Token 在未作废前按 `admin:full` 兼容处理；建议为自动化工具重建最小权限 Token 并作废旧 Token。

---

## 5. 其他运行时安全基线

- **网络暴露红线**：生产环境仅暴露 Caddy 的 `80` / `443` 端口；`postgres`、`redis` 与 Caddy Admin API `2019` 仅在内部网络可达。
- **备份加密与敏感恢复**：全站导出备份支持强口令加密（`VANBLOG_BACKUP_ENCRYPTION_KEY`）；重置密码与调试 super token 入口仅允许来自受信任内网/本机回环。
- **静态目录白名单与内容遮罩**：`/static/*` 仅暴露白名单子目录，支持后台配置敏感词与路径遮罩（`PublicMask`）。
