# 原生评论系统与内置 AI 自动打标（Comments & AI Tagging）

> 风险分级：**评论审核 L1（`comment:moderate` + MCP 已覆盖）；评论全局设置与通知测试 L3；内置 AI 打标 L2/L3（外部 AI 直接用 MCP 改文章标签更安全）**。

---

## 1. 是什么与解决什么问题

- **原生评论系统**：VanBlog 已彻底移除旧版独立的 Waline 服务，评论存储、反垃圾、审核与邮件/通知全部内置在 `packages/server` 中（后台菜单 `评论管理` + `系统设置 → 评论设置`）。
- **内置 AI 自动打标（`数据管理 → AI 打标`）**：针对已有存量文章，支持在后台填写 OpenAI 兼容接口（`baseUrl`、`apiKey`、模型与提示词），批量让大模型读取正文后自动生成并写回标签。

---

## 2. 核心机制与代码位置

| 模块 | 后台页面 | 后端控制器 |
| --- | --- | --- |
| 评论审核与设置 | [`packages/admin/src/pages/CommentManage/`](../../packages/admin/src/pages/CommentManage/index.jsx)、[`CommentTab.jsx`](../../packages/admin/src/pages/SystemConfig/tabs/CommentTab.jsx) | [`comment.controller.ts`](../../packages/server/src/controller/admin/comment/comment.controller.ts)、[`comment-notify.controller.ts`](../../packages/server/src/controller/admin/comment/comment-notify.controller.ts) |
| 内置 AI 打标 | `packages/admin/src/pages/DataManage/tabs/AITagging.jsx` | `packages/server/src/controller/admin/` 下的 `ai-tagging/ai-tagging.controller.ts` |

---

## 3. 接口与权限矩阵

### 评论管理接口（`/api/admin/comment`）

| Method | 路径 | 所需 Token Scope | 用途 |
| --- | --- | --- | --- |
| `GET` | `/api/admin/comment` | `comment:moderate` | 分页筛选评论列表（状态/目标文章/关键词） |
| `GET` | `/api/admin/comment/stats` | `comment:moderate` | 获取各状态评论统计数 |
| `POST` | `/api/admin/comment/batch` | `comment:moderate` | 批量审核、标为垃圾、软删或彻底清理 |
| `PATCH` | `/api/admin/comment/:id` | `comment:moderate` | 编辑评论内容、修改审核状态或置顶 |
| `DELETE` | `/api/admin/comment/:id` | `comment:moderate` | 软删除单条评论 |
| `DELETE` | `/api/admin/comment/:id/purge` | `comment:moderate` | 永久物理清理单条评论 |
| `POST` | `/api/admin/comment/:id/reply` | `comment:moderate` | 以博主官方身份回复指定评论 |
| `GET` / `PUT` | `/api/admin/comment/setting` | `admin:full` | 读取或修改评论全局开关、反垃圾策略、邮件/Webhook 通知配置 |
| `POST` | `/api/admin/comment/notify/test` | `admin:full` | 发送测试通知校验 SMTP/Webhook 配置 |

> 对应 MCP 工具：`get_comment_stats`、`list_comments`、`moderate_comment`、`reply_comment`（详见 [`docs/ai/mcp.md`](../ai/mcp.md)）。

### 内置 AI 打标接口（当前全部需 `admin:full`）

对应后端控制器 `AITaggingController`（位于 `packages/server` 的 `controller/admin` 下 `ai-tagging` 目录），接口前缀为 `/api/admin` 拼接 `ai-tagging`。

| Method | 子路径（相对上述前缀） | 用途 |
| --- | --- | --- |
| `GET` / `PUT` | `/config` | 读取或更新 OpenAI 兼容端点、模型与提示词配置 |
| `GET` | `/articles` | 拉取待打标文章列表 |
| `POST` | `/generate` | 调用已配置模型生成建议标签 |
| `PUT` | `/article/:id/tags` | 保存指定文章标签（传 `skipISR: true` 可跳过单篇立即刷新） |
| `POST` | `/trigger-isr` | 批量打标完成后手动触发一次全站 ISR 与标签页刷新 |

---

## 4. 安全边界与常见坑点

1. **协作者无权进评论管理**：`/api/admin/comment*` 属于 `superAdminOnlyRoutePrefixes`，协作者登录后台看不到也调不通评论审核；但**持有 `comment:moderate` 作用域的 API Token 或 MCP 可以审核与回复**。
2. **评论隐私与流水线脱敏**：评论触发的 `afterCommentCreate` / `afterCommentApprove` 流水线事件会自动剔除评论者的邮箱、IP 和 UA，保护访客隐私。
3. **批量打标请用 `skipISR: true`**：如果通过上述 `PUT .../article/:id/tags` 接口连续给几十篇文章改标签，每篇都触发一次全站 ISR 会严重拖慢响应；应传入 `skipISR: true`，全部写完后再调一次 `POST .../trigger-isr`。

---

## 5. AI 交互方式与后续接入建议

- **评论巡检（已可直接落地）**：AI 已能通过 MCP 的 `get_comment_stats`、`list_comments`、`moderate_comment` 和 `reply_comment` 配合 [`vanblog-comment-patrol`](../ai/skills/vanblog-comment-patrol/SKILL.md) 完成每日评论审核与草拟回复。
- **给文章批量打标签的更优路线**：如果你已经让外部 AI（如你的桌面/CLI Agent）连上了 VanBlog MCP，**不需要**再去后台配内置打标功能（`ai-tagging`）的 API Key 也不需要给 `admin:full` Token——外部 AI 直接用 MCP 的 `list_articles` + `get_article` + `list_categories_and_tags` + `update_article` 就能在 `content:read` + `content:write` 最小权限下高质量完成统一标签整理。
