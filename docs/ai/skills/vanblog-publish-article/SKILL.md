---
name: vanblog-publish-article
description: 通过 VanBlog HTTP API 与分级 API Token（Scoped API Token）自检凭证、上传图片、管理草稿与发布/更新文章。
---

# SKILL: vanblog-publish-article

> 用途：通过 VanBlog 官方 HTTP API 使用[分级 API Token](../../../architecture/security.md#4-分级-api-token-scoped-api-tokens) 创建、更新、上传图片或发布文章。若使用支持 MCP 协议的客户端，建议优先参考 [`docs/ai/mcp.md`](../../mcp.md) 直接接入内置 stdio MCP Server（`packages/mcp`）。

---

## 1. 先决条件（由用户在后台完成，仅一次）

1. 以管理员身份登录 `/admin`。
2. 进入「**系统设置 → Token 管理**」标签页。
3. 点击右上角「**新建**」，填写名称（例如 `publisher-bot`），按最小权限勾选所需作用域：
   - 写/发文章 + 传图最小组合：`content:read`、`content:write`、`media:upload`（一般无需勾选 `admin:full`）。
4. 提交后在**一次性弹窗**中复制 Token 明文与环境变量片段（服务端仅存哈希，关闭后不可再次查看）：
   - `VANBLOG_BASE_URL`（或 `VANBLOG_URL`）：例如 `https://blog.example.com` 或 `http://127.0.0.1:18080`
   - `VANBLOG_TOKEN`：90 天有效期的分级 JWT

> ⚠️ 严禁将 `VANBLOG_TOKEN` 写入仓库、日志或对外文档；仅通过环境变量或当次命令行参数传递。

---

## 2. 鉴权规则

- **所有管理请求都必须带 HTTP Header：`token: <VANBLOG_TOKEN>`**（全小写字段名）。
- **不要**使用 `Authorization: Bearer ...`，VanBlog 服务端只校验 `token` 请求头。
- 请求体为 JSON 时需额外加 `Content-Type: application/json`。
- 常见状态码：
  - `401 Unauthorized`：Token 错误、过期或已在后台被删除。
  - `403 Forbidden`：当前 Token 的 `scopes` 不包含该接口所需权限（例如尝试访问 `/api/admin/token` 列表或 `/api/admin/backup/*`）。
  - `{ "statusCode": 401, "message": "演示站禁止修改此项！" }`：目标站点开启了演示只读模式。
- 成功响应统一结构：`{ "statusCode": 200, "data": <payload> }`。

---

## 3. 核心接口速查

Base URL 记作 `${BASE}`，即 `VANBLOG_BASE_URL`。

| 目的 | Method | 路径 | 所需 Scope |
| --- | --- | --- | --- |
| 自检 Token 有效性及作用域 | GET | `${BASE}/api/admin/token/verify` | 任意有效 API Token |
| 一步到位创建并发布文章 | POST | `${BASE}/api/admin/article` | `content:write` |
| 更新文章 | PUT | `${BASE}/api/admin/article/:id` | `content:write` |
| 删除文章（软删） | DELETE | `${BASE}/api/admin/article/:id` | `content:write` |
| 获取单篇文章 | GET | `${BASE}/api/admin/article/:idOrPathname` | `content:read` |
| 创建草稿 | POST | `${BASE}/api/admin/draft` | `content:write` |
| 草稿 → 正式文章 | POST | `${BASE}/api/admin/draft/publish?id=<draftId>` | `content:write` |
| 上传图片（multipart，字段名 `file`） | POST | `${BASE}/api/admin/img/upload` | `media:upload` |

> VanBlog 通过表结构区分状态：存在于 `article` 即已发布，存在于 `draft` 即草稿。前台隐藏请传 `hidden: true`；密码加密请传 `private: true` + `password`；置顶用 `top`（数字越大越靠前）。
> 注意：默认配置下 `/api/public/article` 等公开原始数据接口对外部匿名请求返回 `404`，请始终通过 `/api/admin/article*`（携带 `token:`）读写文章数据。

---

## 4. 创建文章的字段说明（`POST /api/admin/article`）

| 字段 | 类型 | 必填 | 说明 / 默认 |
| --- | --- | --- | --- |
| `title` | string | ✅ | 文章标题 |
| `category` | string | ✅ | 分类名（不存在时自动创建） |
| `content` | string | ❌ | Markdown 正文，默认 `""` |
| `tags` | string[] | ❌ | 标签数组，默认 `[]` |
| `top` | number | ❌ | 置顶权重，`0`=不置顶 |
| `hidden` | boolean | ❌ | `true`=前台隐藏，默认 `false` |
| `private` | boolean | ❌ | `true`=密码加密，默认 `false` |
| `password` | string | ❌ | 仅 `private: true` 时生效 |
| `pathname` | string | ❌ | 自定义 URL slug，**不能纯数字、不能重复** |
| `author` | string | ❌ | 作者名 |
| `copyright` | string | ❌ | 版权声明 |
| `createdAt` | ISO Date | ❌ | 不传默认当前时间 |
| `updatedAt` | ISO Date | ❌ | 不传默认当前时间 |

**禁止手传的自动字段：** `id`、`viewer`、`visited`、`deleted`。

---

## 5. 标准工作流

### 步骤 1：自检 Token 与作用域

```bash
curl -sS "$VANBLOG_BASE_URL/api/admin/token/verify" \
  -H "token: $VANBLOG_TOKEN"
# => {"statusCode":200,"data":{"valid":true,"name":"publisher-bot","tokenType":"api","scopes":["content:read","content:write","media:upload"]}}
```

若返回 `401` 或缺少 `content:write`，停止操作并提示用户重新颁发带对应作用域的 Token。

### 步骤 2（可选）：上传图片

```bash
curl -sS -X POST "$VANBLOG_BASE_URL/api/admin/img/upload?withWaterMark=false" \
  -H "token: $VANBLOG_TOKEN" \
  -F "file=@/abs/path/to/cover.png"
# => {"statusCode":200,"data":{"src":"/static/img/xxxx.webp","isNew":true}}
```

优先把返回的 `data.src` 相对路径写入 Markdown（`![封面](/static/img/xxxx.webp)`），方便站点迁移域名。

### 步骤 3：发前脱敏预检（推荐）并创建/发布文章

若文章包含示例代码、接口配置或命令输出，可在发布前调用 `POST /api/admin/setting/public-mask/preview`（需 `content:write`，MCP 工具为 `preview_public_mask`）用站内已保存的脱敏规则干跑检查，确认 `hasHits` 为 `false` 后再发布：

```bash
curl -sS -X POST "$VANBLOG_BASE_URL/api/admin/setting/public-mask/preview" \
  -H "token: $VANBLOG_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"text":"..."}'
```

确认无误后创建并发布文章：

```bash
curl -sS -X POST "$VANBLOG_BASE_URL/api/admin/article" \
  -H "token: $VANBLOG_TOKEN" \
  -H "Content-Type: application/json" \
  -d @- <<'JSON'
{
  "title": "通过 API 发布的文章",
  "category": "随笔",
  "tags": ["api", "vanblog"],
  "content": "# Hello VanBlog\n\n这是通过 `/api/admin/article` 创建的。",
  "hidden": false,
  "private": false,
  "top": 0,
  "pathname": "hello-vanblog-api"
}
JSON
```

成功返回 `{ "statusCode": 200, "data": { "id": 123, ... } }`，前台访问地址为 `${BASE}/post/<pathname 或 id>`。

---

## 6. 草稿两步流

```bash
# 1) 创建草稿
curl -sS -X POST "$VANBLOG_BASE_URL/api/admin/draft" \
  -H "token: $VANBLOG_TOKEN" -H "Content-Type: application/json" \
  -d '{"title":"草稿标题","category":"随笔","tags":["demo"],"content":"草稿正文"}'

# 2) 发布草稿
curl -sS -X POST "$VANBLOG_BASE_URL/api/admin/draft/publish?id=7" \
  -H "token: $VANBLOG_TOKEN" -H "Content-Type: application/json" \
  -d '{"hidden":false,"private":false,"pathname":"my-post"}'
```

---

## 7. 错误排查

| 现象 | 原因 / 处理 |
| --- | --- |
| `401 Unauthorized` | Token 错误、过期、被删除，或未使用 `token:` 请求头 |
| `403 Forbidden` | 当前 Token 未勾选该接口所需的 scope（或访问了备份/系统管理接口） |
| `400` 且提示 pathname 相关 | `pathname` 为纯数字或与已有文章冲突 |
| 提交后中文乱码 | 缺少 `Content-Type: application/json` |
| 文章创建成功但前台不可见 | 检查 `hidden: true` 或 `private: true` |

---

## 8. 执行约束

1. 只使用 `token:` 请求头；不使用 `Authorization: Bearer ...`。
2. 禁止将 `VANBLOG_TOKEN` 写入代码或提交至 Git。
3. 未指定 `category` 时向用户确认，不自行臆造。
4. 存在 `pathname` 冲突风险时，先调 `GET /api/admin/article/<pathname>` 检查。
5. 每次发布/更新完成后，向用户返回文章 `id`、`pathname` 与访问链接。
