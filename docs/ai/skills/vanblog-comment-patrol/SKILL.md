---
name: vanblog-comment-patrol
description: 每日拉取 VanBlog 评论统计与待审/疑似垃圾评论，按判定规则分类、草拟博主回复并在人工确认后批量执行审核或回复。
---

# SKILL: vanblog-comment-patrol

> 用途：配合内置 MCP（`packages/mcp`）或 HTTP API（需 `comment:moderate` 作用域）完成每日评论巡检、垃圾筛查、回复草拟与批量审核。参考背景：[`docs/knowledge/comments-and-ai-tagging.md`](../../../knowledge/comments-and-ai-tagging.md)。

---

## 1. 前置检查与所需权限

1. 调用 MCP `verify_token`（或 `GET /api/admin/token/verify`），确认生效作用域包含 `comment:moderate`；若需读文章上下文辅助起草回复，建议同时具备 `content:read`。
2. 严禁为评论巡检 Token 勾选 `admin:full`；`comment:moderate` 已涵盖列表、统计、单条/批量审核、回复与删除，且不会触碰评论全局通知设置或 SMTP 凭据。

---

## 2. 标准巡检流程

### 步骤 1：查看统计与待处理队列

- 调 `get_comment_stats`（对应 `GET /api/admin/comment/stats`），先掌握当前 `pending`、`approved`、`spam`、`deleted` 数量与最新评论概览。
- 当 `pending > 0` 时，按分页循环调用 `list_comments(status: 'pending', page, pageSize: 50)`（每页最多 100 条）拉取全部待审评论；必要时再检查 `status: 'spam'` 是否有误杀。
- 评论目标 `target` 契约为 `post:<articleId>` 或 `page:<link|about>`。若评论针对具体文章且需结合原文语境回复，用 `get_article(idOrPathname: String(articleId))` 读取原文。

### 步骤 2：按判定规则分流

| 类别 | 判定特征 | 建议动作 | 是否可直接执行 |
| --- | --- | --- | --- |
| **明显正常交流** | 针对文章内容提问、技术讨论、勘误或礼貌致谢，无推广外链与引流词 | 建议 `approve`；若有提问则附带**回复草案** | 需人工确认（除非用户明确开启全自动放行） |
| **明显垃圾 / 广告** | 灰产/SEO 外链堆砌、纯无意义乱码、批量营销话术、与正文毫无关联的引流昵称或网址 | 建议标为 `spam`（或 `delete`） | 列出清单后批量 `moderate_comment(ids, action: 'spam')` |
| **边界模糊 / 需博主判断** | 带个人博客链接但内容较短、疑似误杀的 `spam`、涉及争议或敏感提问、或含图片外链 | 标为 `待定`，给出上下文摘要与两种处理建议 | **必须人工拍板** |

### 步骤 3：输出审核清单与回复草案（人工确认门禁）

在**未获得博主明确确认前，不擅自批量放行、删评或发官方回复**。按如下紧凑表格呈现给用户确认：

1. **汇总**：待审总数 / 建议放行 / 建议标垃圾 / 待博主拍板。
2. **建议 `approve` + 回复草案**：每条列出 `id`、`targetTitle`、评论者 `nick`、摘要、拟回复文本（控制语气自然简洁，不暴露隐私字段）。
3. **建议 `spam` / `delete`**：列出 `id`、`nick`、命中原因，供一句话确认批处理。

### 步骤 4：确认后执行写操作

- 批量通过 / 标垃圾 / 软删 / 物理清理：使用 `moderate_comment(ids: [...], action: 'approve' | 'spam' | 'delete' | 'purge')`。
- 单条编辑内容、改状态或置顶根评论：使用 `moderate_comment(id, status, pinned, content)`（注意：服务端仅允许**根评论** `parentId === null` 置顶）。
- 发送官方回复：使用 `reply_comment(id, content)`（`POST /api/admin/comment/:id/reply`）。

---

## 3. 执行约束

1. **禁止主动物理清空（`purge`）未确认评论**：删除优先用 `spam` 或软删 `delete`，只有用户明确要求彻底清理已确认垃圾时才用 `purge`。
2. **禁止在公开回复里引用评论者敏感元数据**：评论列表会返回 `mail`、`ip`、`ua` 供管理员判断，严禁把这些字段带入 `reply_comment` 正文或公开日志。
3. **评论渲染 Schema 为严格子集**：官方回复支持常规 Markdown 文本与链接，避免复杂 HTML 标签。
4. **若遇 HTTP `401` 演示站拦截**：提示目标站点处于演示只读模式，终止写入。
