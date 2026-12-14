---
name: vanblog-article-maintenance
description: 通过 MCP 或 HTTP API 批量巡检 VanBlog 存量文章：统一分类/标签命名、检查失效图片与外链、排查缺失摘要标记与不规范 pathname。
---

# SKILL: vanblog-article-maintenance

> 用途：定期对 VanBlog 存量文章与图床资源做只读体检与可控批量治理，在最小权限（`content:read` + `content:write`，可选 `media:upload` / `meta:write`）下安全执行。

---

## 1. 前置检查与所需权限

1. 调用 MCP `verify_token`（或 `GET /api/admin/token/verify`）核对生效权限：
   - **仅出体检报告（只读）**：`content:read`（排查图床孤儿图另需 `media:upload`）。
   - **批量写回文章修复**：需额外具备 `content:write`。
   - **全局重命名/合并/删除标签或分类排序**：需额外具备 `meta:write`（若未勾选则改用逐篇 `update_article` 更新 `tags`）。
2. **严禁**请求或使用 `admin:full`；单篇文章修订历史自带自动快照（`list_article_revisions` / `restore_article_revision`），单篇修改可逆，但批量写回前仍必须先给用户看干跑清单。

---

## 2. 四项标准巡检维度

### 维度 A：标签与分类一致性

1. 调用 `list_categories_and_tags` 获取全量分类与标签。
2. 分页遍历 `list_articles(page, pageSize: 100, toListView: true)` 统计每篇文章的 `category`、`categories` 与 `tags`。
3. 识别常见问题：
   - 同义/大小写分裂标签（如 `React` vs `react`、`k8s` vs `Kubernetes`、`MCP` vs `mcp`）。
   - 标签数过多（如单篇 > 6 个）或空标签文章。
   - **修复策略**：
     - 全站同义标签合并/重命名：若有 `meta:write`，可用 `manage_tag(action: 'rename', name, newName)` 一次重命名；否则通过 `update_article(id, { tags })` 逐篇归一。
     - 修正后如发现标签统计与文章不同步且具备 `meta:write`，可调 `manage_tag(action: 'sync')`。

### 维度 B：图片引用核对与孤儿图排查

1. 调用 `list_images(all: true)`（需要 `media:upload`）获取图床全部已入库图片（`realPath`、`sign`、`name`、`exists`）。
2. 遍历文章正文（`get_article`）以及 `list_drafts(toListView: false)`（默认 `toListView: true` 会省略草稿正文）、`list_moments` 正文，提取 Markdown 图片语法 `![...](url)` 与 HTML `<img>` URL：
   - **缺失/异常本地文件**：检查 `exists === false` 的本地图床记录，或正文中指向 `/static/img/...` 但不在 `list_images` 清单中的悬空本地路径。
   - **外链图片盘点**：统计非 `/static/` 开头的第三方图床 URL，标记潜在防盗链或失效风险（需要时可下载后用 `upload_image` 转存本地相对路径）。
   - **孤儿图候选清单**：找出在所有文章、草稿、动态及站点 Logo/头像中均未出现的图床 `sign` 与 `realPath`。**注意**：`packages/mcp` 故意不暴露 `DELETE /api/admin/img/:sign`，生成清单后交由管理员在后台「图片管理」核对删除。

### 维度 C：摘要截断标记与正文规范

VanBlog 列表页摘要以 `<!-- more -->` 为显式截断点（否则由 `articlePreview.ts` 按固定长度自动截断）。巡检正文时检查：
1. 长文章（例如正文 > 600 字）是否缺失 `<!-- more -->` 显式摘要标记，或 `<!-- more -->` 放在代码块内部导致截断异常。
2. 是否意外遗留本地调试地址（如 `http://127.0.0.1:18080`、`http://localhost:3000`）或未脱敏密钥占位符。

### 维度 D：自定义 `pathname` 规范化

1. 检查文章 `pathname` 是否存在以下问题：
   - 纯数字（服务端会直接拒绝与 ID 冲突）。
   - 含空格、中文未编码字符、大写字母或特殊符号，导致分享 URL 不稳定。
   - 缺少自定义 `pathname` 的重点长文（可按英文标题建议 kebab-case slug，但**默认不主动修改已有已收录文章的 `pathname`，以免破坏外部 SEO/旧链接**）。

---

## 3. 执行门禁（先体检报告，确认后再批量修改）

1. **Phase 1（只读扫描）**：先输出完整巡检报告，列出受影响文章 `id`、`title`、问题分类与拟修改前后对比（diff 摘要）。
2. **Phase 2（人工确认后写回）**：
   - 用户确认要修的范围后，逐篇调用 `update_article(id, ...)`（只传发生变更的字段，不覆盖未改字段）。
   - 每次修改完成后，告知用户已更新的文章 `id` 列表；如发现误改，立即使用 `list_article_revisions(id)` + `restore_article_revision(id, revisionId)` 回滚。
   - 不要为了改单个标签把私密文章的 `private` / `password` 字段覆盖清空。
