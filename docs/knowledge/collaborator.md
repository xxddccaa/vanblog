# 协作者与权限体系（Collaborator）

> 风险分级：**L3（账号与权限配置，需超级管理员 / `admin:full`）**。本文说明 VanBlog 后台三种身份模型、协作者的 11 项细粒度权限、关联读取映射，以及修改协作者会导致全员失效的常见陷阱。

---

## 1. 是什么与解决什么问题

VanBlog 在单博主超级管理员之外，提供了**协作者（Collaborator）**机制：在后台 **系统设置 → 账号与协作者**（[`packages/admin/src/pages/SystemConfig/tabs/User.jsx`](../../packages/admin/src/pages/SystemConfig/tabs/User.jsx)）中添加多个受限编辑账号，允许他人协助撰写或修改文章、草稿、私密文档和清理图片，而不能触碰站点设置、Token、备份、评论后台或流水线。

---

## 2. 核心机制与代码位置

| 层次 | 路径 | 职责 |
| --- | --- | --- |
| 协作者接口 | [`packages/server/src/controller/admin/collaborator/collaborator.controller.ts`](../../packages/server/src/controller/admin/collaborator/collaborator.controller.ts) | 协作者列表、创建、更新、删除 |
| 权限映射定义 | [`packages/server/src/types/access/access.ts`](../../packages/server/src/types/access/access.ts) | 定义 `LimitPermission`、`permissionPathMap`、`relatedPermissionRouteMap` 与 `superAdminOnlyRoutePrefixes` |
| 路由守卫 | [`packages/server/src/provider/access/access.guard.ts`](../../packages/server/src/provider/access/access.guard.ts) | 按请求方法、路由路径与当前身份判定是否放行 |
| Token 作用域定义 | [`packages/server/src/types/access/tokenScopes.ts`](../../packages/server/src/types/access/tokenScopes.ts) | 控制 `tokenType === 'api'` 的外部自动化 Token 权限 |

### 三种后台身份的判定优先级（`AccessGuard.validateRequest`）

1. **分级 API Token（`user.tokenType === 'api'`）**：走 `isRouteAllowedForApiTokenScopes(normalizedKey, user.scopes)`，与协作者权限体系完全独立。
2. **超级管理员（`user.id == 0`）**：会话登录主账号，直接放行全部后台路由。
3. **协作者账号（`user.id > 0`）**：
   - 第一步：命中 `superAdminOnlyRoutePrefixes` 直接返回 `false`（**即使协作者权限包含 `'all'` 也照样拦截**）。
   - 第二步：命中 `publicRoutes` 放行；否则检查 `user.permissions` 是否含 `'all'`、直接写入权限（`permissionRoutes`）或关联读取权限（`relatedPermissionRouteMap`）。

---

## 3. 接口、权限码与数据契约

### 后台 HTTP 接口（`/api/admin/collaborator/`）

| Method | 路径 | 用途 |
| --- | --- | --- |
| `GET` | `/api/admin/collaborator` | 获取所有协作者配置列表 |
| `GET` | `/api/admin/collaborator/list` | 获取主管理员（`id: 0`）与所有协作者的 `id` / `nickname` 汇总（用于文章作者筛选等） |
| `POST` | `/api/admin/collaborator` | 创建协作者 |
| `PUT` | `/api/admin/collaborator` | 更新协作者信息或权限 |
| `DELETE` | `/api/admin/collaborator/:id` | 按正整数 ID 删除协作者 |

### 11 项细粒度权限码（`LimitPermission`）与关联映射

| 权限码 | 直接授权路由 | 通过 `relatedPermissionRouteMap` 自动解锁的关联路由 |
| --- | --- | --- |
| `article:create` | `POST /api/admin/article` | 文章列表、单篇详情、修订历史只读、搜索、按链接检索 |
| `article:update` | `PUT /api/admin/article/:id` | 上述只读路由 + **恢复历史版本**（`POST /api/admin/article/:id/revisions/:revisionId/restore`） |
| `article:delete` | `DELETE /api/admin/article/:id` | 上述文章只读路由 |
| `draft:create` | `POST /api/admin/draft` | 草稿列表、详情、搜索 |
| `draft:update` | `PUT /api/admin/draft/:id` | 草稿列表、详情、搜索 |
| `draft:delete` | `DELETE /api/admin/draft/:id` | 草稿列表、详情、搜索 |
| `draft:publish` | `POST /api/admin/draft/publish` | 草稿只读路由 + **定时发布设置**（`POST /api/admin/draft/:id/schedule`） |
| `document:create` | `POST /api/admin/document` | 私密文档列表、详情、搜索、树形结构、文档库查询与导出 |
| `document:update` | `PUT /api/admin/document/:id` | 同上私密文档只读与导出路由 |
| `document:delete` | `DELETE /api/admin/document/:id` | 同上私密文档只读与导出路由 |
| `img:delete` | `DELETE /api/admin/img/:sign` | 仅限删除指定签名图片 |
| `all` | 除 `superAdminOnlyRoutePrefixes` 外的其余非超管受控路由 | — |

---

## 4. 安全边界与常见坑点

1. **修改或删除任意协作者会导致「所有协作者同时掉线」**：`PUT /api/admin/collaborator` 与 `DELETE /api/admin/collaborator/:id` 都会调用 `tokenProvider.disableAllCollaborator()` 吊销全站协作者登录态。如果多人正在后台编辑草稿，操作前需提前提醒保存。
2. **协作者 `'all'` 不等于超级管理员**：`superAdminOnlyRoutePrefixes` 明确拦截以下模块，协作者无法访问：
   - Token 管理（`/api/admin/token`）、全站备份与自动备份（`/backup`、`/auto-backup`）、Caddy HTTPS（`/caddy`）
   - 协作者自身管理（`/collaborator`）、系统设置（`/setting`）、自定义页面（`/customPage`）、流水线（`/pipeline`）
   - ISR 控制（`/isr`）、AI 打标（`/ai-tagging`）、统计分析（`/analysis`）、日志（`/log`）
   - 导航与图标（`/icon`、`/nav-category`、`/nav-tool`）、搜索重建（`/search`）、账号改密/调试令牌（`/auth`）、站点元数据（`/meta/*`）以及评论管理（`/comment`）。
3. **演示站拦截**：`config.demo == true` 时所有协作者增删改接口返回 `statusCode: 401`（演示站禁止修改）。

---

## 5. AI 交互方式与后续接入建议

- **当前权限**：`/api/admin/collaborator*` 位于 `HIGH_RISK_ROUTE_PREFIXES`，**普通 AI Token（无 `admin:full`）调用即返回 `403`**，`packages/mcp` 也不注册账号管理类工具。
- **AI 使用建议**：当用户询问「为什么某协作者改不了导航/审不了评论/突然被踢出登录」时，AI 应直接引用本文档第 3、4 节定位权限映射或 `disableAllCollaborator()` 机制；账号口令与协作者增删保持由人类管理员在 `/admin` 完成，不建议为 AI 开放协作者写权限。
