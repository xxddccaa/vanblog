# AI MCP 接入指南

VanBlog 内置了零外部依赖的 stdio MCP Server（包路径：[`packages/mcp`](../packages/mcp)），基于 Node.js 22 原生 `fetch` 与标准 `stdin/stdout` JSON-RPC 2.0 实现，可接入任意兼容 stdio MCP 协议的客户端，在**最小权限 API Token** 约束下完成写作、发布、传图与评论审核。

---

## 1. 设计原则

- **零额外依赖**：`packages/mcp` 不引入第三方运行时包，不增加生产容器攻击面，也不需要额外常驻进程。
- **最小权限隔离**：必须配合[分级 API Token](./SECURITY.md#4-分级-api-token-scoped-api-tokens) 使用；默认仅授予文章/草稿/动态/传图/评论审核权限，Server 会在路由守卫拒绝备份清库、账号改密、系统设置等高危请求（HTTP `403`）。
- **工具面裁剪**：MCP Server 本身不注册任何备份、清库、用户权限、系统设置或流水线类工具，从工具定义与后端鉴权两层同时收口。

---

## 2. 创建分级 API Token

1. 登录后台 `/admin`，进入 **系统设置 → Token 管理**。
2. 点击右上角 **新建**，填写易于辨识的名称（例如 `mcp-writer`）。
3. 按需勾选权限范围（推荐保持默认 4 项勾选即可，**不要**勾选 `admin:full`）：
   - `content:read`：读取文章、草稿、动态、分类与标签
   - `content:write`：创建、编辑、发布与删除文章/草稿/动态
   - `media:upload`：上传本地图片到 VanBlog 图床
   - `comment:moderate`：查看、审核、批量处理与回复评论
4. 提交后，在**仅展示一次**的弹窗中复制 `VANBLOG_TOKEN` 与环境变量片段妥善保存。

> 若后续不再使用某个终端，直接在「Token 管理」列表中点击 **删除** 即可令该 Token 立即失效。

---

## 3. MCP 客户端配置

将以下配置添加到你的 MCP 客户端配置中（请替换 `args` 中的仓库路径、站点地址 `VANBLOG_URL` 以及上一步生成的 `VANBLOG_TOKEN`）：

```json
{
  "mcpServers": {
    "vanblog": {
      "command": "node",
      "args": ["/abs/path/to/vanblog/packages/mcp/bin/vanblog-mcp.mjs"],
      "env": {
        "VANBLOG_URL": "https://your-blog.example.com",
        "VANBLOG_TOKEN": "<从后台一次性弹窗复制的 Scoped API Token>"
      }
    }
  }
}
```

也可以先在本地终端做一次无副作用的连通与权限自检：

```bash
printf '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"verify_token","arguments":{}}}\n' \
  | VANBLOG_URL=https://your-blog.example.com VANBLOG_TOKEN='<YOUR_TOKEN>' \
    node /abs/path/to/vanblog/packages/mcp/bin/vanblog-mcp.mjs
```

预期输出 `valid: true` 及对应的 `scopes` 列表；若使用旧地址导致 HTTP `401` 或 `403`，请检查 `VANBLOG_URL`、Header 代理以及当前 Token 勾选的作用域。

---

## 4. 可用工具清单（22 个安全工具）

| 分组 | 工具名 | 说明 | 所需 Token Scope |
| --- | --- | --- | --- |
| 凭证自检 | `verify_token` | 检查 Token 有效性并返回名称与生效权限列表 | 任意有效 API Token |
| 文章管理 | `list_articles` | 分页/按分类/标签/标题检索文章列表 | `content:read` |
| 文章管理 | `get_article` | 按数字 ID 或 `pathname` 获取单篇文章正文 | `content:read` |
| 文章管理 | `create_article` | 一步创建并发布（或设为隐藏/加密）文章 | `content:write` |
| 文章管理 | `update_article` | 按 ID 更新文章标题、分类、标签、正文或属性 | `content:write` |
| 文章管理 | `list_article_revisions` | 按文章 ID 查看保存的历史版本快照列表 | `content:read` |
| 文章管理 | `get_article_revision` | 获取指定历史版本的完整正文与属性 | `content:read` |
| 文章管理 | `restore_article_revision` | 将文章回滚至指定历史版本（回滚前会自动保留当前快照） | `content:write` |
| 文章管理 | `delete_article` | 按 ID 软删除指定文章 | `content:write` |
| 草稿管理 | `list_drafts` | 分页检索未发布草稿列表 | `content:read` |
| 草稿管理 | `get_draft` | 按 ID 获取单个草稿正文 | `content:read` |
| 草稿管理 | `create_draft` | 保存新草稿（可选直接设定 `scheduledAt` 定时发布） | `content:write` |
| 草稿管理 | `update_draft` | 按 ID 更新草稿正文、元信息或定时计划 | `content:write` |
| 草稿管理 | `publish_draft` | 将已有草稿发布为正式文章 | `content:write` |
| 草稿管理 | `schedule_draft` | 设置或取消（`scheduledAt: null`）草稿的定时自动发布计划 | `content:write` |
| 动态管理 | `list_moments` | 分页获取动态列表 | `content:read` |
| 动态管理 | `create_moment` | 发布一条短动态 | `content:write` |
| 图床上传 | `upload_image` | 读取本地图片文件（支持 `.png/.jpg/.jpeg/.webp/.gif/.svg/.avif`）上传至图床 | `media:upload` |
| 分类标签 | `list_categories_and_tags` | 获取全部分类与标签列表 | `content:read` |
| 评论管理 | `list_comments` | 按状态/目标/关键词筛选评论 | `comment:moderate` |
| 评论管理 | `moderate_comment` | 单条编辑/置顶/审核（`PATCH`）或批量审核/标垃圾/删除/彻底清理（`POST /batch`） | `comment:moderate` |
| 评论管理 | `reply_comment` | 以管理员身份官方回复指定评论 | `comment:moderate` |

### 明确未暴露的高危能力

出于最小权限原则，`packages/mcp` **故意不包含**以下能力（即使手动构造请求，未勾选 `admin:full` 的 Token 也会被后端 `AccessGuard` 直接返回 `403`）：

- 全站数据导入/导出与清空（`/api/admin/backup*`）
- API Token 管理（创建、查看或吊销其他 Token）
- 管理员登录凭据与协作者权限修改
- 站点设置、HTTPS/Caddy、流水线脚本与日志清理
