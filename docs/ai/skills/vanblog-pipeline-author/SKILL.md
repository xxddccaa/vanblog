---
name: vanblog-pipeline-author
description: 严格依据 VanBlog 流水线 12 个系统事件与沙箱禁用规则编写和自检 Pipeline 脚本草案（由管理员在后台审阅保存）。
---

# SKILL: vanblog-pipeline-author

> 用途：生成符合 VanBlog 流水线（Pipeline）运行契约与沙箱安全限制的 JavaScript 脚本草案及测试样例。背景知识：[`docs/knowledge/pipeline.md`](../../../knowledge/pipeline.md)。

---

## 1. 核心定位与人工边界

- 默认未勾选 `pipeline:read` / `pipeline:draft` / `admin:full` 的常规 AI Token 无法读写或触发流水线（返回 HTTP `403`）。
- 若需 AI 协助排障或直接保存草稿，可在后台为 Token 加选 `pipeline:read`（查看流水线与 `runPipeline` 日志）和 `pipeline:draft`（调用 `create_pipeline_draft` / `update_pipeline_draft` 创建/更新 **`enabled: false`** 的禁用态草稿）；**启用开关、删除与触发执行仍必须由管理员在 `/admin` 人工操作**，也可沿用「AI 生成脚本 → 管理员粘贴保存」流程。

---

## 2. 12 个系统事件硬契约（必须精确匹配 `eventName`）

流水线按 `passive` 分为**拦截改写类（`passive: false`）**与**旁路通知类（`passive: true`）**：

| `eventName` | 中文名 | `passive` | 触发时机与 `input` 行为 |
| --- | --- | --- | --- |
| `beforeUpdateArticle` | 更新文章之前 | `false` | **仅在发布草稿（`DraftController.publish`）与定时发布任务中触发**（当前直接调用 `POST/PUT /api/admin/article` 或 MCP `create_article`/`update_article` 不会触发）；修改 `input` 会覆盖入库值 |
| `beforeUpdateDraft` | 更新草稿之前 | `false` | 创建/保存/更新草稿前；**直接修改 `input` 属性会覆盖入库草稿内容** |
| `afterUpdateArticle` | 更新文章之后 | `true` | **仅在发布草稿与定时发布任务完成后触发** |
| `deleteArticle` | 删除文章 | `true` | 保留系统事件名（当前 `ArticleController.deleteArticle` 未派发此事件） |
| `afterUpdateDraft` | 更新草稿之后 | `true` | 创建/保存/更新草稿之后 |
| `deleteDraft` | 删除草稿 | `true` | 删除草稿时 |
| `afterCommentCreate` | 新评论之后 | `true` | 访客或博主发表评论后（含待审/垃圾），传入评论与页面信息，**不含邮箱、IP 和 UA** |
| `afterCommentApprove` | 评论审核通过之后 | `true` | 评论审核通过之后，传入评论与页面信息，**不含邮箱、IP 和 UA** |
| `updateSiteInfo` | 更新站点信息 | `true` | 更新站点设置后 |
| `login` | 登录 | `true` | 后台登录事件 |
| `logout` | 登出 | `true` | 后台登出事件 |
| `manualTriggerEvent` | 手动触发事件 | `true` | 通过后台按钮或 `POST /api/admin/pipeline/trigger/:id` 手动触发 |

---

## 3. 脚本运行模板与硬约束

服务端 `PipelineProvider.saveOrUpdateScriptToRunnerPath()` 会将用户脚本直接嵌入如下包装器的 `try { ... } catch` 中（独立 `fork` 子进程，Node `--permission` + `--max-old-space-size=128`）：

```js
process.on('message', async (msg) => {
  input = msg;
  try {
    // <--- 你的流水线脚本直接写在这里 --->
    process.send({ status: 'success', output: input, logs });
  } catch (err) {
    process.send({ status: 'error', output: err, logs });
  }
});
```

### 必须遵守的编写规则

1. **直接读写预定义变量 `input`**：不要用 `module.exports = ...` 或 `export default ...`，也不要写外层 `main()` 忘记调用；`passive: false` 事件只需就地修改 `input`（例如 `input.tags = ...`）或给 `input` 重新赋值。
2. **异步操作必须在顶层使用 `await`**：外层已经是 `async (msg) => ...`；所有 Promise 都必须在顶层 `await`，未 `await` 的异步回调会在 `process.send(...)` 之后丢失结果。
3. **禁止使用被沙箱拦截的模块与网络原语**（`sandbox-preload.cjs` 会直接抛错阻断）：
   - **禁止 Node 内置模块**（含 `node:` 前缀）：`child_process`、`cluster`、`dgram`、`dns`、`http`、`http2`、`https`、`module`、`net`、`tls`、`worker_threads`
   - **禁止原生绑定**：`cares_wrap`、`http_parser`、`pipe_wrap`、`stream_wrap`、`tcp_wrap`、`udp_wrap`
   - **禁止全局网络对象**：`fetch`（`globalThis.fetch === undefined`）、`WebSocket`、`EventSource`
   - **禁止依赖安装后门**：依赖包名仅限标准 npm 包名格式，且安装时强制带 `--ignore-scripts`；若只是纯文本/数据处理，优先**零依赖**实现。
4. **严格遵守资源与输出上限**：
   - 单次执行超时 **`30000 ms`（30 秒）**，禁止死循环或长阻塞。
   - `console.log` 上限 **`100` 条 / `64 KB`**；最终通过 IPC 回传的 `{ status, output, logs }` 序列化后不得超过 **`1 MB`**。
   - 进程启动参数含 `--permission --allow-fs-read=<runnerPath>`，不要读写外部文件系统路径。
5. **防御性判空**：`input` 字段可能为可选或空对象（如新建/局部更新），读写 `input.content`、`input.tags` 等字段前必须做 `typeof` / `Array.isArray` 防御判断，避免 `TypeError` 阻断文章保存流程。

---

## 4. 交付模板（每次输出必须包含 4 项）

向用户输出流水线方案时，按以下 4 块交付：

1. **事件与副作用确认**：说明选用的 `eventName`、`passive` 属性（是否会修改入库数据），以及是否依赖环境变量 `VAN_BLOG_PIPELINE_EXECUTION_ENABLED=true`（**生产环境默认关闭执行**）。
2. **合规脚本代码**：可直接粘贴到 `/admin` 流水线编辑框的完整 JS 代码（无 `module.exports`，顶层 `await`，零禁用模块）。
3. **建议依赖列表（`deps`）**：若无外部包需求，明确写 `[]`。
4. **本地测试输入/预期输出样例**：给出一组 JSON `input` 样例与预期 `output` / `logs`，方便用户在后台点「测试/手动触发」验证。
