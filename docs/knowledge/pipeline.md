# 后台流水线（Pipeline）知识手册与 AI 接入规划

> 风险分级：**L3（高危 / 人机协同）**。本文先完整梳理当前代码库中流水线的真实机制与安全边界，为下一阶段确定「如何让 AI 操作流水线」提供决策基线。

---

## 1. 是什么与解决什么问题

流水线（Pipeline）是 VanBlog 后台内置的**事件驱动 JavaScript 钩子引擎**，位于后台 `/admin/` 的流水线管理页（[`packages/admin/src/pages/Pipeline/`](../../packages/admin/src/pages/Pipeline/index.tsx)）。用户可以在特定博客生命周期事件发生时（或手动触发时），自动执行一段自定义 JS 脚本对输入数据 `input` 进行加工，或触发旁路动作。

---

## 2. 核心机制与代码位置

| 层次 | 路径 | 职责 |
| --- | --- | --- |
| 系统事件定义 | [`packages/server/src/types/event.ts`](../../packages/server/src/types/event.ts) | 定义全部 12 个系统事件与 `passive` 属性 |
| 后台接口 | [`packages/server/src/controller/admin/pipeline/pipeline.controller.ts`](../../packages/server/src/controller/admin/pipeline/pipeline.controller.ts) | 暴露 `/api/admin/pipeline*` 增删改查与手动触发接口 |
| 运行时与子进程调度 | [`packages/server/src/provider/pipeline/pipeline.provider.ts`](../../packages/server/src/provider/pipeline/pipeline.provider.ts) | 脚本落盘、依赖安装（`pnpm add --ignore-scripts`）、`fork` 子进程执行与 30 秒超时控制 |
| 沙箱预加载 | [`packages/server/src/provider/pipeline/pipelineSandbox.ts`](../../packages/server/src/provider/pipeline/pipelineSandbox.ts) | 生成 `sandbox-preload.cjs` 拦截危险模块与网络原语 |
| 执行日志 | `packages/admin/src/pages/LogManage/tabs/Pipeline.tsx` | 查看流水线运行日志与状态 |

### 12 个系统事件清单（来自 `VanblogSystemEvents`）

流水线事件按 `passive` 分为两类——**`passive: false` 会拦截写入流程并用脚本返回的 `input` 覆盖入库数据**；**`passive: true` 为旁路通知**。

| `eventName` | 中文名 | `passive` | 触发时机与数据说明 |
| --- | --- | --- | --- |
| `beforeUpdateArticle` | 更新文章之前 | `false`（可改写入库值） | **仅在发布草稿（`DraftController.publish`）与定时发布任务中触发**（当前 `ArticleController` 的直接增删改未接入此钩子）；修改 `input` 并返回会改变落库数据 |
| `beforeUpdateDraft` | 更新草稿之前 | `false`（可改写入库值） | 创建/保存/更新草稿前；修改 `input` 并返回会改变落库草稿内容 |
| `afterUpdateArticle` | 更新文章之后 | `true` | **仅在发布草稿与定时发布任务完成后触发**（直接调用文章增改接口不触发） |
| `deleteArticle` | 删除文章 | `true` | 保留事件名（当前 `ArticleController.deleteArticle` 未派发该事件） |
| `afterUpdateDraft` | 更新草稿之后 | `true` | 创建/保存/更新草稿之后 |
| `deleteDraft` | 删除草稿 | `true` | 删除草稿时 |
| `afterCommentCreate` | 新评论之后 | `true` | 访客或博主发表评论后（含待审核/疑似垃圾），传入评论与页面信息，**不含邮箱、IP 和 UA** |
| `afterCommentApprove` | 评论审核通过之后 | `true` | 评论审核通过之后，传入评论与页面信息，**不含邮箱、IP 和 UA** |
| `updateSiteInfo` | 更新站点信息 | `true` | 更新站点设置后 |
| `login` | 登录 | `true` | 后台登录事件 |
| `logout` | 登出 | `true` | 后台登出事件 |
| `manualTriggerEvent` | 手动触发事件 | `true` | 通过后台按钮或 `POST /api/admin/pipeline/trigger/:id` 手动执行 |

---

## 3. 接口与脚本编写契约

### 后台 HTTP 接口（`/api/admin/pipeline`）

| Method | 路径 | 用途 |
| --- | --- | --- |
| `GET` | `/api/admin/pipeline` | 获取全部流水线列表 |
| `GET` | `/api/admin/pipeline/config` | 获取系统事件定义清单（`VanblogSystemEvents`） |
| `GET` | `/api/admin/pipeline/:id` | 获取单条流水线详情与脚本内容 |
| `POST` | `/api/admin/pipeline` | 创建流水线 |
| `PUT` | `/api/admin/pipeline/:id` | 更新流水线配置或脚本 |
| `DELETE` | `/api/admin/pipeline/:id` | 删除流水线 |
| `POST` | `/api/admin/pipeline/trigger/:id` | 手动触发指定 ID 流水线（请求体 `{ "input": ... }`） |

### 脚本模板契约（来自 `PipelineProvider.createPipeline`）

- 流水线运行在带 `process.on('message', async (msg) => ...)` 包装的独立子进程中。
- 脚本内通过预定义变量 `input` 读取输入，异步操作必须在顶层使用 `await`（否则直接被忽略）；执行完毕后自动回传修改后的 `input` 与最多 `100` 条 / `64 KB` 的 `console.log` 输出。
- 单次执行超时限制为 `30000 ms`（30 秒），IPC 消息上限 `1 MB`。

---

## 4. 安全边界与当前默认状态

1. **生产环境默认关闭执行**：`PipelineProvider.isPipelineExecutionEnabled()` 在 `NODE_ENV === 'production'` 时默认返回 `false`，除非显式设置环境变量 `VAN_BLOG_PIPELINE_EXECUTION_ENABLED=true`。未启用时调用运行接口会直接抛出 `ServiceUnavailableException`。
2. **沙箱模块与网络隔离**：子进程预加载 `sandbox-preload.cjs`（[`pipelineSandbox.ts`](../../packages/server/src/provider/pipeline/pipelineSandbox.ts)），禁用：
   - Node 模块：`child_process`、`cluster`、`dgram`、`dns`、`http`、`http2`、`https`、`module`、`net`、`tls`、`worker_threads`
   - 原生绑定：`cares_wrap`、`http_parser`、`pipe_wrap`、`stream_wrap`、`tcp_wrap`、`udp_wrap`
   - 全局网络对象：`globalThis.fetch`、`globalThis.WebSocket`、`globalThis.EventSource`
3. **当前 AI 权限状态**：`/api/admin/pipeline*` 默认位于 `HIGH_RISK_ROUTE_PREFIXES`（[`tokenScopes.ts`](../../packages/server/src/types/access/tokenScopes.ts)），未勾选 `pipeline:read` / `pipeline:draft` / `admin:full` 的常规写作 Token 调用返回 `403`。现已支持**受控只读诊断与草稿写入**：
   - `pipeline:read`：允许调用 `GET /api/admin/pipeline*` 与 `GET /api/admin/log?event=runPipeline` 查看流水线脚本和执行日志（MCP：`list_pipelines`、`get_pipeline_config`、`get_pipeline`、`list_pipeline_logs`）。
   - `pipeline:draft`：允许调用 `POST /api/admin/pipeline` 与 `PUT /api/admin/pipeline/:id` 创建或修改草稿，后端强制锁定 `enabled: false`（传入 `enabled: true` 返回 `403`），删除与 `POST /trigger/:id` 仍仅限管理员（MCP：`create_pipeline_draft`、`update_pipeline_draft`）。

---

## 5. AI 接入方案与当前落地状态

| 方案 | 做法 | 安全边界 | 当前状态 |
| --- | --- | --- | --- |
| **方案 1：AI 生成 + 人工粘贴审核** | 使用 [`docs/ai/skills/vanblog-pipeline-author/SKILL.md`](../ai/skills/vanblog-pipeline-author/SKILL.md) 约束 AI 按 `input` / 顶层 `await` / 12 事件契约 / 沙箱禁用列表生成代码和单测样例 | 最高；AI 无法直接改写服务端脚本 | ✅ 已落地 `SKILL.md` |
| **方案 2：只读诊断 + 草稿态受控写入（已落地）** | 通过 `pipeline:read` 读取脚本与 `runPipeline` 日志排障；通过 `pipeline:draft` 创建/更新 `enabled: false` 草稿，**开关启用、删除与触发必须人工在 `/admin` 操作** | 高；AI 无法直接激活代码到线上事件链路 | ✅ 已落地后端守卫与 `packages/mcp` 工具 |
| **方案 3：受控事件触发白名单** | 仅允许特定 Token 对显式允许 AI 触发的流水线调用 `POST /api/admin/pipeline/trigger/:id`，不允许 AI 改动脚本代码 | 中高；脚本逻辑由人预先写死，AI 只传 `input` 触发 | ⏳ 未来按需扩展 |
