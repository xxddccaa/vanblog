# 核心数据流与鉴权机制

本文说明 VanBlog 四条最核心的运行时链路（写入发布、SSR 读取隔离、私密站门禁、AI 管控鉴权），交互视图可在 [`docs/architecture/diagram.html`](./diagram.html) 切换标签页查看。

---

## 1. 内容写入、流水线钩子与全网刷新链

无论是人在 `/admin/` 后台点击发布，还是 AI 通过 `packages/mcp` / HTTP Skill 调用 `/api/admin/article`（或发布草稿），写入后都会经过同一套数据与缓存刷新管线：

```mermaid
sequenceDiagram
  autonumber
  participant Caller as Admin / MCP / HTTP Skill
  participant Caddy as Caddy (/api/*)
  participant Server as Server (NestJS)
  participant Hook as Pipeline 沙箱 (可选)
  participant DB as PostgreSQL
  participant Website as Website ISR (3001)
  participant CF as Cloudflare (可选)

  Caller->>Caddy: POST /api/admin/article (header: token)
  Caddy->>Server: 透传请求（剥离伪造内部头）
  Server->>Server: AccessGuard 校验作用域 (content:write)
  opt 启用流水线且绑定 beforeUpdateArticle
    Server->>Hook: fork 子进程 + sandbox-preload.cjs
    Hook-->>Server: 返回修改后的文章 payload
  end
  Server->>DB: 写入/更新文章记录
  opt 绑定 afterUpdateArticle
    Server-->>Hook: 异步旁路通知（passive: true）
  end
  Server->>Server: 刷新 search-index.json 与 sitemap.xml
  Server->>Website: POST /api/revalidate (x-vanblog-isr-token)
  Server->>CF: 按 Cache-Tag / 绝对 URL 触发 Purge
  Server-->>Caller: 200 { id, pathname, ... }
```

### 关键实现位置

- 校验与路由守卫：[`packages/server/src/provider/access/access.guard.ts`](../../packages/server/src/provider/access/access.guard.ts)
- 流水线钩子与沙箱：[`packages/server/src/provider/pipeline/pipeline.provider.ts`](../../packages/server/src/provider/pipeline/pipeline.provider.ts) 与 [`pipelineSandbox.ts`](../../packages/server/src/provider/pipeline/pipelineSandbox.ts)
- ISR 与缓存刷新协调：[`packages/server/src/provider/isr/isr.provider.ts`](../../packages/server/src/provider/isr/isr.provider.ts)
- Cloudflare Purge 实现：[`packages/server/src/provider/cloudflare-cache/cloudflare-cache.provider.ts`](../../packages/server/src/provider/cloudflare-cache/cloudflare-cache.provider.ts)

---

## 2. 前台 SSR / ISR 读取与 Public API 内网隔离

为了防止外部脚本直接抓取 `/api/public/article` 或 `/api/public/meta` 批量导出全站 Markdown 原文，默认部署启用了 **Public API Guard**，把「原始内容取数」和「浏览器互动接口」拆开：

```mermaid
flowchart TB
  Browser["外部浏览器 / 爬虫"] -->|GET /post/hello| Caddy
  Browser -->|GET /api/public/article| Caddy
  Browser -->|GET /api/public/comment · /search| Caddy

  Caddy -->|"handle /api/* 强制删除<br/>X-Vanblog-Internal-Token"| Guard["Server PublicApiGuardMiddleware"]
  Guard -->|交互白名单路径| Interactive["正常放行（带 ETag/Cache-Tag）"]
  Guard -->|原始数据路径且无内部密钥/管理员会话| Reject404["返回 404 Not Found"]

  Caddy -->|页面路由| NextProxy["Website proxy.ts<br/>注入 CSP nonce · 剥离 utm_* · 归一化 x-vanblog-theme"]
  NextProxy --> WebsiteSSR["Next.js SSR<br/>(utils/loadConfig.ts)"]
  WebsiteSSR -->|内网直连 server:3000<br/>附带 x-vanblog-internal-token| Guard
  Guard -->|timingSafeEqual 校验通过| RawData["返回文章与元数据"]
```

### 共享密钥同步机制

- `server` 与 `website` 通过共同的共享密钥 `VANBLOG_SHARED_SECRET` 互信（Compose 挂载同一日志卷自动持久化至 `vanblog-shared.secret`；升级场景仍兼容读取 `WALINE_JWT_TOKEN` 与旧文件 `waline.jwt`）。
- 完整保护接口清单与交互白名单见 [`docs/architecture/security.md`](./security.md#2-公开数据接口内网化public-api-guard)。

---

## 3. 全站隐私模式与加密文章门禁

当后台开启全站隐私模式（`privateSite = 'true'`）时，前后端会同时收口缓存并拦截匿名读取：

1. **前台门禁**：[`packages/website/proxy.ts`](../../packages/website/proxy.ts) 检查受保护页面请求是否携带有效 `vanblog_token` Cookie；未授权时 307 重定向至登录页，并写入 `Cache-Control: private, no-store, max-age=0` 与 `CDN-Cache-Control: no-store`，防止 CDN 缓存隐私内容或跳转。
2. **后台接口门禁**：`private-site.middleware.ts` 对匿名访问返回未授权拦截，仅放行登录与公开门禁校验接口（`/api/public/private-site/access`、`POST /api/public/verify-admin-token`）；Next.js SSR 在持有 `x-vanblog-internal-token` 时仍可完成服务端渲染前置校验。
3. **管理员预览隔离**：后台「风格工作台」通过同源 `/preview/theme` iframe 渲染固定样例，响应带 `private, no-store` 与 `X-Robots-Tag: noindex, nofollow`，不触发真实统计写入。

---

## 4. AI 管控平面与分级 Token 鉴权流

VanBlog 将「让 AI 安全管博客」约束在**工具裁剪**与**后端作用域**双层边界内：

```mermaid
flowchart LR
  subgraph Client["AI 调用侧"]
    MCP["MCP 客户端<br/>(packages/mcp tools + resources)"]
    Skill["HTTP Skill / CLI<br/>(docs/ai/skills/)"]
  end

  subgraph Auth["鉴权与作用域层"]
    Header["HTTP Header: token: &lt;VANBLOG_TOKEN&gt;<br/>(不使用 Authorization: Bearer)"]
    Guard["Server AccessGuard<br/>isRouteAllowedForApiTokenScopes()"]
  end

  subgraph Surface["后端接口能力面"]
    Safe["默认允许的 4 组能力<br/>content:read · content:write<br/>media:upload · comment:moderate"]
    Meta["显式勾选 meta:write<br/>分类/标签/站点信息/导航/友链"]
    Danger["默认 403 拒绝（需 admin:full）<br/>backup · token · auth · setting · caddy · pipeline · log"]
  end

  MCP --> Header
  Skill --> Header
  Header --> Guard
  Guard --> Safe
  Guard --> Meta
  Guard -.->|未勾选 admin:full 直接 403| Danger
```

### AI 使用时的 3 条硬约束

1. **请求头约定**：VanBlog 管理接口只校验全小写的 `token: <VANBLOG_TOKEN>`，不认 `Authorization: Bearer`。
2. **最小权限原则**：创建 AI 专用 Token 时只保留默认 4 项（或按需加 `meta:write`），不要勾选 `admin:full`。
3. **工具与接口对齐**：MCP 层本身不注册高危工具；即使绕过 MCP 直接拼 HTTP 请求，`AccessGuard` 的 `HIGH_RISK_ROUTE_PREFIXES`（见 [`packages/server/src/types/access/tokenScopes.ts`](../../packages/server/src/types/access/tokenScopes.ts)）也会直接拦截返回 `403`。
