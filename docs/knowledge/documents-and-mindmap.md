# 私密文档库与思维导图（Documents & MindMap）

> 风险分级：**私密文档 L1（`content:read/write` + MCP 已覆盖）；思维导图 L2（当前需 `admin:full`）**。这两个偏门功能都在 `/admin/` 独立菜单下管理个人知识库，不直接暴露到公开博客首页。

---

## 1. 是什么与解决什么问题

- **私密文档（`Document`）**：树形结构的私人笔记与知识库系统，支持划分多个「文档库（`library`）」与多级嵌套「文档（`document`）」，适合沉淀不公开发表的私有资料，并支持与草稿双向转换（`convert-to-draft` / `convert-to-document`）。
- **思维导图（`MindMap`）**：基于 MindElixir 的可视化脑图编辑器，数据以 JSON 结构持久化，并在创建、修改、删除时同步更新后台搜索索引。

---

## 2. 核心机制与代码位置

| 模块 | 后台页面 | 后端控制器 |
| --- | --- | --- |
| 私密文档 | [`packages/admin/src/pages/Document/index.jsx`](../../packages/admin/src/pages/Document/index.jsx) | [`packages/server/src/controller/admin/document/document.controller.ts`](../../packages/server/src/controller/admin/document/document.controller.ts) |
| 思维导图 | [`packages/admin/src/pages/MindMap/index.jsx`](../../packages/admin/src/pages/MindMap/index.jsx) | [`packages/server/src/controller/admin/mindmap/mindmap.controller.ts`](../../packages/server/src/controller/admin/mindmap/mindmap.controller.ts) |

---

## 3. 接口与数据契约

### 私密文档（`/api/admin/document`）

| Method | 路径 | 所需 Token Scope | 说明 |
| --- | --- | --- | --- |
| `GET` | `/api/admin/document` | `content:read` | 分页检索（支持 `library_id`、`parent_id`、`type=library\|document`、`title`、`author`、`toListView`） |
| `GET` | `/api/admin/document/libraries` | `content:read` | 获取全部文档库列表 |
| `GET` | `/api/admin/document/library/:id` | `content:read` | 获取指定文档库下的文档 |
| `GET` | `/api/admin/document/tree?library_id=...` | `content:read` | 获取文档库树形目录 |
| `GET` | `/api/admin/document/search?value=...` | `content:read` | 搜索文档 |
| `GET` | `/api/admin/document/:id` | `content:read` | 获取单篇文档内容 |
| `GET` | `/api/admin/document/library/:id/export` | `admin:full`（未在 `content:read` 白名单） | 导出整库文档（协作者具 `document:*` 时也可访问） |
| `POST` | `/api/admin/document` | `content:write` | 创建文档库或子文档 |
| `PUT` | `/api/admin/document/:id` | `content:write` | 更新文档内容或标题 |
| `PUT` | `/api/admin/document/:id/move` | `content:write` | 移动文档节点到其他父节点或调整位置 |
| `DELETE` | `/api/admin/document/:id` | `content:write` | 删除文档或文档库 |
| `POST` | `/api/admin/document/:id/convert-to-draft` | `content:write` | 将私密文档转为草稿（准备公开发布） |
| `POST` | `/api/admin/draft/:id/convert-to-document` | `content:write` | 将草稿收归为私密文档 |

### 思维导图（`/api/admin/mindmap`）

| Method | 路径 | 说明 |
| --- | --- | --- |
| `GET` | `/api/admin/mindmap` | 分页获取导图列表（支持 `title`、`author`、`sortCreatedAt`、时间范围） |
| `GET` | `/api/admin/mindmap/search?value=...` | 检索导图 |
| `GET` | `/api/admin/mindmap/:id` | 获取单个导图 JSON 节点数据 |
| `POST` | `/api/admin/mindmap` | 创建导图（缺省 `author` 自动取当前用户昵称），同步触发 `searchIndexProvider.generateSearchIndex` |
| `PUT` | `/api/admin/mindmap/:id` | 更新导图内容，同步触发搜索索引更新 |
| `DELETE` | `/api/admin/mindmap/:id` | 删除导图，同步触发搜索索引更新 |

---

## 4. 安全边界与常见坑点

1. **私密文档的定位不是加密博客文章**：需要对外展示但凭密码访问的内容，应创建为带 `private: true` + `password` 的普通文章；`Document` 仅存在于 `/admin/` 管理后台，不生成前台 `/post/` 路由。
2. **Token 作用域差异**：
   - `tokenScopes.ts` 已把 `/api/admin/document*` 纳入默认 `content:read` / `content:write` 白名单（**除了** `/library/:id/export`）。
   - `/api/admin/mindmap*` 目前**不在**任何细粒度 Scoped Token 允许列表中，常规 AI Token 调用会返回 `403`。
3. **思维导图格式约束**：导图正文需遵循 MindElixir 数据结构（参考 `packages/admin/src/pages/MindMap/mindElixirData.ts`），直接写损坏的 JSON 会导致后台画布白屏。

---

## 5. AI 交互方式与后续接入建议

- **私密文档已直接打通 MCP 闭环**：借助 `packages/mcp` 提供的 `list_document_libraries`、`get_document_tree`、`list_documents`、`search_documents`、`get_document`、`create_document`、`update_document`、`move_document`、`delete_document`、`convert_document_to_draft` 与 `convert_draft_to_document`，持有默认 `content:read` + `content:write` 的 `VANBLOG_TOKEN` 即可跑通「AI 整理私人知识库 → 打磨完毕一键转为草稿发布」工作流。
- **下阶段扩展建议**：
  - 如需 AI 帮忙生成思维导图大纲，可新建 `mindmap:write` scope 或在 `vanblog-mindmap` Skill 中约束输出合法的 MindElixir 节点 JSON。
