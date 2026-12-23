# AI 管控博客指南（MCP 与 Skills）

本目录面向**负责运营、写作、排版与维护 VanBlog 内容的 AI 代理与自动化客户端**。接入前建议先扫一眼系统架构与权限边界：[`docs/architecture/overview.md`](../architecture/overview.md) 与 [`docs/architecture/security.md`](../architecture/security.md)。

---

## 1. 接入方式选择：MCP 还是 HTTP Skill？

| 场景 | 推荐入口 | 适用原因 | 文档 |
| --- | --- | --- | --- |
| 支持 MCP 协议的对话客户端 / 编辑器 | 内置 stdio MCP Server（`packages/mcp`） | 零外部依赖、直接暴露强类型安全工具面、不暴露高危管理接口 | [`docs/ai/mcp.md`](./mcp.md) |
| 无 MCP 环境的终端脚本 / CI / HTTP Agent | 标准 `SKILL.md`（基于官方 HTTP API） | 按统一步骤校验 Token、传图、发布文章，只依赖 `curl` 或 HTTP 请求 | [`docs/ai/skills/vanblog-publish-article/SKILL.md`](./skills/vanblog-publish-article/SKILL.md) |
| 需要先理解后台某子系统机制与操作边界 | 后台子系统知识库 | 说明功能原理、风险等级、允许与禁止的 API 范围 | [`docs/knowledge/README.md`](../knowledge/README.md) |

---

## 2. 分级 API Token 最小授权建议

在 `/admin` → **系统设置 → Token 管理** 创建 AI 专用 Token，**不要**使用管理员登录密码或 `admin:full`：

| AI 角色 | 推荐勾选 Scopes | 可完成操作 | 禁止越界能力 |
| --- | --- | --- | --- |
| 日常写作与评论运营（推荐默认） | `content:read`、`content:write`、`media:upload`、`comment:moderate` | 文章/版本回滚、草稿与定时发布、动态、传图、发前脱敏预检、评论审核与回复 | 备份清库、改密、Token 管理、系统设置、流水线、`/nav` 导航页 |
| 扩展信息维护（按需加选） | 在默认 4 项基础上加选 `meta:write`、`nav:write` | 额外允许维护分类、标签、站点信息、导航菜单、友链、打赏、社交配置与 `/nav` 工具箱 | 仍拦截备份清库、改密与系统设置 |
| 流水线协同排障与草稿（按需加选） | 按需加选 `pipeline:read`、`pipeline:draft` | 只读查看流水线脚本与 `runPipeline` 日志排障、创建/修改 `enabled: false` 草稿（启用仍需人工操作） | 无法启用、删除或手动触发流水线 |

> 鉴权硬规则：HTTP 调用必须使用全小写请求头 `token: <VANBLOG_TOKEN>`，禁止使用 `Authorization: Bearer ...`；严禁把真实 Token 提交到代码库或日志中。

---

## 3. Skills 清单与后续扩展位

所有标准化技能统一放在 `docs/ai/skills/<skill-name>/SKILL.md`（带 YAML frontmatter 供外部客户端自动发现与加载）：

| Skill 名称 | 状态 | 覆盖工作流 | 入口 |
| --- | --- | --- | --- |
| `vanblog-publish-article` | ✅ 已就绪 | 自检 Token、上传图床、草稿两步流、直接发布/更新文章 | [`SKILL.md`](./skills/vanblog-publish-article/SKILL.md) |
| `vanblog-comment-patrol` | ✅ 已就绪 | 拉取评论统计与待审队列、区分正常/广告、生成回复草案与批量处理 | [`SKILL.md`](./skills/vanblog-comment-patrol/SKILL.md) |
| `vanblog-pipeline-author` | ✅ 已就绪 | 依据 12 个系统事件与沙箱禁用硬约束编写合规流水线脚本（供人工审阅保存） | [`SKILL.md`](./skills/vanblog-pipeline-author/SKILL.md) |
| `vanblog-article-maintenance` | ✅ 已就绪 | 批量巡检存量文章标签一致、图床孤儿图/死链、缺失 `<!-- more -->` 摘要与 `pathname` 规范 | [`SKILL.md`](./skills/vanblog-article-maintenance/SKILL.md) |
| `vanblog-html-work-author` | ✅ 已就绪 | 编写与调试单页 HTML 作品和 `html-preview` 代码块（零外联 CSP、暗色注入策略、`--vb-*` 变量） | [`SKILL.md`](./skills/vanblog-html-work-author/SKILL.md) |
| `vanblog-local-verify` | ✅ 已就绪 | 核实本机 `18080`/`8020` 开发环境、防卡死 `vitest run`、类型检查、构建与静态路由验活 | [`SKILL.md`](./skills/vanblog-local-verify/SKILL.md) |
| `vanblog-style-tuner` | ⏳ 规划位 | 下阶段配合风格工作台知识文档调整主题预设与排版配置 | — |
