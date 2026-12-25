# AI MCP 接入指南

VanBlog 内置了零外部依赖的 stdio MCP Server（包路径：[`packages/mcp`](../../packages/mcp)），基于 Node.js 22 原生 `fetch` 与标准 `stdin/stdout` JSON-RPC 2.0 实现，可接入任意兼容 stdio MCP 协议的客户端，在**最小权限 API Token** 约束下完成写作、发布、传图与评论审核。

---

## 1. 设计原则

- **零额外依赖**：`packages/mcp` 不引入第三方运行时包，不增加生产容器攻击面，也不需要额外常驻进程。
- **最小权限隔离**：必须配合[分级 API Token](../architecture/security.md#4-分级-api-token-scoped-api-tokens) 使用；默认仅授予文章/草稿/动态/私密文档/传图/评论审核/发前脱敏预检权限（可选按需加选 `meta:write`、`pipeline:read`、`pipeline:draft`、`nav:write`），Server 会在路由守卫拒绝备份清库、账号改密、系统设置或激活流水线等高危请求（HTTP `403`）。
- **工具面裁剪与动态过滤**：MCP Server 本身不注册任何备份、清库、用户权限、系统设置，也不提供启用/删除/触发流水线的工具；同时在 `tools/list` 与 `tools/call` 两侧默认调用 `verify_token` 按当前 Token 拥有的作用域自动裁剪与拦截（支持 `--all-tools` 或 `VANBLOG_MCP_ALL_TOOLS=1` 关闭裁剪），从工具定义、上下文可见性、客户端调用拦截与后端鉴权四层收口。
- **本地上传边界防护**：`upload_image` 默认限制单文件体积不超过 `MAX_UPLOAD_BYTES`（默认 20MB，可通过 `VANBLOG_MCP_MAX_UPLOAD_BYTES` 调整），并支持通过 `VANBLOG_MCP_UPLOAD_ROOT` 限定允许读取的本地根目录白名单（经 `fs.realpath` 防止路径穿越与软链逃逸）。
- **行为注解与危险动作隔离**：所有工具均附带 MCP 标准 `annotations`（`readOnlyHint`、`destructiveHint`、`idempotentHint`、`openWorldHint: false`），并将不可逆的评论物理清库拆分为需显式 `confirm: true` 的独立工具 `purge_comment`。
- **内置文档资源（Resources）**：通过 MCP `resources/list` 与 `resources/read` 暴露 `vanblog://docs/...` 文档资源（`docs/README.md`、`docs/architecture/`、`docs/knowledge/`、`docs/ai/`），即使纯对话或远程客户端本地没有源码仓库，AI 也能直接读取博客架构与子系统规则。

---

## 2. 创建分级 API Token

1. 登录后台 `/admin`，进入 **系统设置 → Token 管理**。
2. 点击右上角 **新建**，填写易于辨识的名称（例如 `mcp-writer`）。
3. 按需勾选权限范围（推荐保持默认 4 项勾选即可，**不要**勾选 `admin:full`）：
   - `content:read`：读取文章、草稿、动态、私密文档、分类、标签与基础元数据
   - `content:write`：创建、编辑、发布与删除文章/草稿/动态/私密文档，以及发前脱敏预检（`preview_public_mask`）
   - `media:upload`：上传本地图片与查询图床列表
   - `comment:moderate`：查看、统计、审核、批量处理与回复评论
   - `analytics:read`（可选）：只读查看博客流量统计、热门文章排行与互动洞察（`get_blog_analytics`、`get_welcome_insights`）
   - `meta:write`（可选）：管理分类、标签、关于页、友链与顶部导航菜单（其余 `meta:write` 接口如打赏/社交或会重启前台的 `/api/admin/meta/site` 写入分别保留走 HTTP API 与 `admin:full`）
   - `pipeline:read`（可选）：只读查看流水线脚本、系统事件定义与运行日志（`runPipeline`）
   - `pipeline:draft`（可选）：创建或更新禁用态（`enabled: false`）流水线草稿，启用必须人工在后台点击
   - `nav:write`（可选）：管理 `/nav` 导航工具箱分类与工具卡片
4. 提交后，在**仅展示一次**的弹窗中复制 `VANBLOG_TOKEN`、环境变量片段或预填好域名与 Token 的 `mcpServers` JSON 配置妥善保存。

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

## 4. 可用工具清单（70 个安全工具）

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
| 草稿管理 | `delete_draft` | 按 ID 删除未发布的草稿 | `content:write` |
| 草稿管理 | `convert_draft_to_document` | 将草稿转为指定文档库下的私密文档并删除原草稿 | `content:write` |
| 动态管理 | `list_moments` | 分页获取动态列表 | `content:read` |
| 动态管理 | `create_moment` | 发布一条短动态 | `content:write` |
| 动态管理 | `update_moment` | 按 ID 更新已有短动态正文 | `content:write` |
| 动态管理 | `delete_moment` | 按 ID 软删除指定短动态 | `content:write` |
| 私密文档 | `list_documents` | 分页/按文档库/父文档/关键词检索私密文档与文档库 | `content:read` |
| 私密文档 | `list_document_libraries` | 获取全部私密文档库列表 | `content:read` |
| 私密文档 | `get_document_tree` | 获取私密文档库树形目录（可选指定 `library_id`） | `content:read` |
| 私密文档 | `search_documents` | 按标题或正文关键词检索私密文档 | `content:read` |
| 混合检索 | `hybrid_search_blog` | 关键词 + pgvector 语义融合检索全站文章、草稿、动态与私密文档（可选 `type`/`mode`/`limit`；`type: 'mindmap'` 需 `admin:full`），写作前召回旧文并提取站内锚点内链 | `content:read` |
| 私密文档 | `get_document` | 按 ID 获取单篇私密文档正文与属性 | `content:read` |
| 私密文档 | `create_document` | 新建私密文档库或子文档 | `content:write` |
| 私密文档 | `update_document` | 按 ID 更新私密文档标题、正文或排序 | `content:write` |
| 私密文档 | `move_document` | 调整私密文档所属父节点、文档库或排序 | `content:write` |
| 私密文档 | `delete_document` | 按 ID 软删除私密文档及其子树 | `content:write` |
| 私密文档 | `convert_document_to_draft` | 将叶子私密文档转为指定分类下的博客草稿 | `content:write` |
| 图床管理 | `list_images` | 分页查询图床图片或传 `all: true` 获取全部图片元数据 | `media:upload` |
| 图床上传 | `upload_image` | 读取本地图片文件（支持 `.png/.jpg/.jpeg/.webp/.gif/.bmp/.ico`，可选 `withWaterMark`/`skipCompress`）上传至图床 | `media:upload` |
| 图床管理 | `delete_image` | 按图片 `sign` 标识删除单张图床图片与文件 | `admin:full` |
| 图床管理 | `scan_article_images` | 扫描全站文章中的图片链接并同步入图床记录 | `admin:full` |
| 分类标签 | `list_categories_and_tags` | 获取全部分类与标签列表 | `content:read` |
| 元数据与配置 | `get_site_meta` | 获取版本、`baseUrl`、评论开关与 `styleConfig` 等基础站点元数据 | `content:read` |
| 元数据与配置 | `get_site_info` | 只读获取站点名称、作者、描述与 `baseUrl` 等站点配置明细 | `meta:write` |
| 元数据与配置 | `manage_category` | 创建、重命名/加密、删除或排序分类 | `meta:write` |
| 元数据与配置 | `manage_tag` | 同步标签聚合、全站重命名标签或删除标签 | `meta:write` |
| 元数据与配置 | `get_about` | 读取关于页 Markdown 正文 | `meta:write` |
| 元数据与配置 | `update_about` | 更新关于页 Markdown 正文 | `meta:write` |
| 元数据与配置 | `manage_links` | 列举、新增/更新或删除友情链接 | `meta:write` |
| 元数据与配置 | `manage_menus` | 读取、更新或重置顶部导航菜单配置 | `meta:write` |
| 评论管理 | `get_comment_stats` | 获取各状态评论统计数与最新评论摘要 | `comment:moderate` |
| 评论管理 | `list_comments` | 按状态/目标/关键词筛选评论 | `comment:moderate` |
| 评论管理 | `moderate_comment` | 单条编辑/置顶/审核（`PATCH`）或批量审核/标垃圾/软删除（`POST /batch`） | `comment:moderate` |
| 评论管理 | `purge_comment` | 不可逆物理清除已删或垃圾评论及其回复链（需显式传 `confirm: true`） | `comment:moderate` |
| 评论管理 | `reply_comment` | 以管理员身份官方回复指定评论 | `comment:moderate` |
| 安全预检 | `preview_public_mask` | 使用已保存的脱敏规则对正文草稿无副作用干跑预检（不暴露规则明细） | `content:write` |
| 流水线诊断 | `list_pipelines` | 列出全部流水线定义（含未启用草稿） | `pipeline:read` |
| 流水线诊断 | `get_pipeline_config` | 获取 12 个系统事件定义与 `passive` 元数据 | `pipeline:read` |
| 流水线诊断 | `get_pipeline` | 按数字 ID 读取单条流水线配置与脚本正文 | `pipeline:read` |
| 流水线诊断 | `list_pipeline_logs` | 分页读取流水线运行日志（`runPipeline`） | `pipeline:read` |
| 流水线草稿 | `create_pipeline_draft` | 创建禁用态（固定 `enabled: false`）流水线草稿供人工审阅启用 | `pipeline:draft` |
| 流水线草稿 | `update_pipeline_draft` | 更新已有流水线草稿内容（禁止传入 `enabled: true`） | `pipeline:draft` |
| 导航工具箱 | `manage_nav_categories` | 列举、创建、更新、删除或排序 `/nav` 工具箱分类 | `nav:write` |
| 导航工具箱 | `manage_nav_tools` | 列举、创建、更新、删除或排序 `/nav` 工具箱卡片 | `nav:write` |
| 专栏管理 | `list_series` | 分页/按状态/关键词检索专栏合集列表 | `content:read` |
| 专栏管理 | `get_series` | 按 ID 读取专栏详情及有序章节绑定列表 | `content:read` |
| 专栏管理 | `create_series` | 创建新专栏（可选草稿/发布/归档状态与封面摘要） | `content:write` |
| 专栏管理 | `update_series` | 按 ID 更新专栏标题、slug、简介、状态或排序权重 | `content:write` |
| 专栏管理 | `set_series_items` | 按乐观锁版本号原子替换与重排专栏内章节文章 ID 列表 | `content:write` |
| 专栏管理 | `delete_series` | 删除专栏编排本身（不删除任何成员文章） | `content:write` |
| 数据洞察 | `get_blog_analytics` | 只读查看站点概览、访问排行（`viewer`）或分类/标签排行（`article`） | `analytics:read` |
| 数据洞察 | `get_welcome_insights` | 只读查看近期热门文章、Reaction 互动汇总及专栏/作品概览 | `analytics:read` |
| 运维管理 | `trigger_isr` | 手动触发全站 Next.js ISR 缓存刷新 | `admin:full` |
| 运维管理 | `get_isr_setting` | 只读查看当前 ISR 模式与延迟配置 | `admin:full` |
| 运维管理 | `get_search_index_status` | 只读查看混合检索与 pgvector 向量索引健康状态 | `admin:full` |

## 5. 可用文档资源（MCP Resources）

`packages/mcp` 在 `initialize` 中声明 `resources: {}` 能力，通过 `resources/list` 与 `resources/read` 暴露以下只读 Markdown 文档（MIME 类型 `text/markdown`）：

- `vanblog://docs/README.md`：文档总索引
- `vanblog://docs/architecture/*.md`：系统拓扑、核心数据流、安全基线
- `vanblog://docs/knowledge/*.md`：9 大后台子系统机制与风险边界
- `vanblog://docs/ai/*.md` 与 `vanblog://docs/ai/skills/*/SKILL.md`：AI 接入指南与标准化运营 Skills

### 明确未暴露的高危能力

出于最小权限原则，`packages/mcp` **故意不包含**以下能力（即使手动构造请求，未勾选 `admin:full` 的 Token 也会被后端 `AccessGuard` 直接返回 `403`）：

- 全站数据导入/导出与清空（`/api/admin/backup*`）
- API Token 管理（创建、查看或吊销其他 Token）
- 管理员登录凭据与协作者权限修改
- 站点设置、HTTPS/Caddy、启用/删除/手动触发流水线、登录/系统审计日志查看与清理
