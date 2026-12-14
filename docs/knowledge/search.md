# 站内混合搜索与向量检索（Hybrid Search & pgvector）

> 风险分级：**L3（Embedding 接口与全站索引配置归 `/api/admin/setting/search` 与 `/api/admin/search/*` 高危管理路由，仅限 `admin:full` / 超级管理员会话；公开检索 `/api/public/search` 与公开分块严格隔离隐藏/加密/私有分类内容并先过 `PublicMaskProvider` 脱敏）**。

---

## 1. 是什么与解决什么问题

VanBlog 在不引入 Elasticsearch / Meilisearch / Qdrant 等外部搜索引擎的前提下，基于现有 **PostgreSQL 16 + `pgvector` + Node 22 原生中文预分词 + Redis 缓存** 提供站内混合检索（关键词 + 语义向量 RRF 融合）：

1. **解决中文多词检索不准**：在 Node 22 侧使用内置 `Intl.Segmenter('zh-CN', { granularity: 'word' })` 对中文句子和代码/环境标识符（如 `VANBLOG_SHARED_SECRET`、`next.config.js`）做对称预分词，再写入 `PostgreSQL` `simple` `TSVECTOR` + `GIN` 索引与 `title` `pg_trgm` 索引。
2. **解决只搜静态整包 JSON 的局限**：按 Markdown `H2`/`H3` 章节切分 `300–500` 字左右分块并保留节标题与锚点（`heading` / `headingAnchor`），支持正文深搜、片段高亮与直接锚点跳转（`/post/<slug>#<headingAnchor>`）。
3. **语义召回与优雅降级**：当 PostgreSQL 启用 `vector` 扩展（`halfvec(1024)` + HNSW 余弦索引）且后台启用 OpenAI 兼容 Embedding 接口时，在单条 SQL CTE 中执行「关键词 + 语义向量」RRF（Reciprocal Rank Fusion）融合排序；未安装扩展或未配置 Embedding 时无痛退化为纯「预分词 GIN + `pg_trgm`」关键词检索。

---

## 2. 核心机制与代码位置

| 模块 | 代码路径 | 职责 |
| --- | --- | --- |
| 扩展与分块表 Schema | [`packages/server/src/storage/structured-data.schema.ts`](../../packages/server/src/storage/structured-data.schema.ts) | 探测 `CREATE EXTENSION IF NOT EXISTS vector` / `halfvec` 类型，维护 `vanblog_search_chunks`、GIN/trgm 索引与 HNSW 索引（支持切换维度安全重建） |
| 分块仓储与 RRF 检索 | [`packages/server/src/storage/structured-data.search-chunks.ts`](../../packages/server/src/storage/structured-data.search-chunks.ts) | 分块增量替换（保留未变 `content_hash` 向量）、待向量化队列查询、单 CTE RRF 融合与 `(source_type, source_id)` 去重 |
| Node 22 分词器与切片器 | [`packages/server/src/provider/search-index/search-tokenizer.ts`](../../packages/server/src/provider/search-index/search-tokenizer.ts)、[`search-chunker.ts`](../../packages/server/src/provider/search-index/search-chunker.ts) | `Intl.Segmenter` 中英文/标识符预分词、YAML/注释/Base64 噪音清理、`H1–H6` 章节切分、高亮片段生成（匹配前台 `heading.tsx` 锚点规则） |
| Embedding 客户端与缓存 | [`packages/server/src/provider/search-index/search-embedding.service.ts`](../../packages/server/src/provider/search-index/search-embedding.service.ts) | OpenAI 兼容 `/embeddings` 调用、SSRF 校验（`aiRequestUrl.ts`）、查询向量 Redis 24h 缓存（`search:qvec:<hash>`）、`1500ms` 超时静默降级 |
| 检索编排与同步入口 | [`packages/server/src/provider/search-index/search-index.provider.ts`](../../packages/server/src/provider/search-index/search-index.provider.ts) | 写入端增量同步、异步 Embedding 队列（单轮最多处理 `8000` 分块，仍有剩余时自动续调度）、`PublicMask` / 隐私分类屏蔽隔离、全量重建与缺失向量补算状态追踪 |
| 后台管理接口与页面 | [`packages/server/src/controller/admin/search/search.controller.ts`](../../packages/server/src/controller/admin/search/search.controller.ts)、[`packages/admin/src/pages/SystemConfig/tabs/Search.tsx`](../../packages/admin/src/pages/SystemConfig/tabs/Search.tsx) | 语义配置读写/连通测试、分块与向量状态面板、全量重建/补算触发及进度轮询 |
| 前台检索与两阶段体验 | [`packages/website/api/search.ts`](../../packages/website/api/search.ts)、[`packages/website/components/SearchCard/index.tsx`](../../packages/website/components/SearchCard/index.tsx) | 直连 `/api/public/search`、180ms 防抖 + `AbortController`、关键词即时返回 → 条件触发语义扩展、`snippetSegments` 安全 `<mark>` 高亮与章节锚点直达 |
| Docker Alpine PG 16 构建 | [`docker/postgres.Dockerfile`](../../docker/postgres.Dockerfile)、[`docker/all-in-one.Dockerfile`](../../docker/all-in-one.Dockerfile) | 基于 Alpine + PostgreSQL 16 编译安装 `pgvector v0.8.7`（`with_llvm=no` + musl libc），避免与存量 `postgres:16-alpine` 数据目录产生 glibc collation 冲突 |

---

## 3. 接口与数据契约

### 公开检索接口（`/api/public/search`）

| Method | 路径 | Query 参数 | 返回关键字段 |
| --- | --- | --- | --- |
| `GET` | `/api/public/search` | `value`（关键词/问句）、`mode`（`auto` \| `keyword` \| `hybrid`）、`limit`（默认 `20`，上限 `100`） | `{ total, data, mode, semanticEnabled, pgvectorAvailable, degraded? }`；命中项含 `id`、`type`、`pathname`、`title`、`snippet`、`snippetSegments`、`heading`、`headingAnchor`、`matchType`、`score`（永不返回全文 `content`） |

### 后台配置与索引接口（仅限 `admin:full` / 超管会话）

| Method | 路径 | 用途 |
| --- | --- | --- |
| `GET` | `/api/admin/setting/search` | 读取搜索设置（`apiKey` 脱敏为空串，返回 `apiKeySet: boolean`） |
| `PUT` | `/api/admin/setting/search` | 保存配置（`apiKey` 留空/不传保留原密钥，传 `null` 清空；变更 `dimensions` 自动重建向量列并触发补算） |
| `POST` | `/api/admin/search/test` | 使用草稿或已保存配置探测 `/embeddings` 连通性与实际返回维度（返回 `latencyMs`、`dimensions`、`dimensionMismatch`） |
| `GET` | `/api/admin/search/status` | 查看 `pgvectorAvailable`、向量维度、公开/后台分块数与向量化进度 |
| `GET` / `POST` | `/api/admin/search/reindex` | 查询或触发后台全量重建（`{ backfillEmbeddings: true }` 或 `{ onlyMissingEmbeddings: true }`） |
| `GET` | `/api/admin/search/all` | 后台统一搜索（`visibility = 'admin'`），覆盖文章、动态、草稿、私密文档与思维导图，支持 `type` 与 `mode` 筛选（`content:read` 可检索文章/动态/草稿/私密文档，`mindmap` 需 `admin:full`） |

---

## 4. 安全边界与常见坑点

1. **可见性与脱敏双重屏障**：
   - 写入 `visibility = 'public'` 分块时，仅允许 `deleted = false`、`hidden = false`、`private = false` 且**不处于私有分类（`vanblog_categories.private_flag = TRUE`）**的文章及未删除动态；文本、标题、分类、标签先经过 `PublicMaskProvider` 脱敏再做分词与 Embedding，禁止敏感原文进入公开检索片段或公开向量请求。
   - **后台私有内容外发提示**：`visibility = 'admin'` 分块包含未脱敏的文章（含隐藏/加密文章）、草稿、私密文档（非 `library`）与思维导图。启用语义向量搜索并配置远程 Embedding API 时，这些后台分块会原文外发至所配置的 `/embeddings` 接口用于补算向量；请仅配置受信任的 Embedding 服务或保持关闭语义搜索（仅使用本地中文预分词关键词索引）。
   - 查询 `visibility = 'public'` 时，SQL CTE 还会实时联查 `vanblog_articles`、`vanblog_categories`、`vanblog_moments` 剔除隐藏/私密/已删除内容，并在构建 `snippetSegments` 前先对片段文本实时执行 `PublicMaskProvider` 脱敏，配合 `PublicOutputInterceptor` 形成兜底隔离。
2. **禁止在存量 Alpine 数据目录上混用 Debian 镜像**：
   - `postgres:16-alpine` 使用 `musl libc`；请始终使用 `docker/postgres.Dockerfile`（或同底座 PG 16 Alpine + `pgvector` 镜像，通过 `VANBLOG_POSTGRES_IMAGE` 指定）而不要切到 Debian glibc 镜像，防止 collation 不一致引起索引异常。
3. **Embedding SSRF、密钥安全与超时保护**：
   - `baseUrl` 经 `normalizeAiRequestBaseUrl` 禁止本地回环（含 IPv4/IPv6 `[::1]`、`[::ffff:127.0.0.1]`）、内网/CGNAT IP 与非 `http(s)` 协议；调用 `/api/admin/search/test` 更改目标 `baseUrl` 时必须显式传入新密钥，不会向未保存的新地址转发已存 `apiKey`。
   - 检索查询 Embedding 设置约 `1500ms` 超时并写入 24h Redis 缓存（Key 含 `baseUrl + model + dimensions`）；上游波动或向量异常时静默退化为关键词结果，不阻塞前台搜索。
4. **维度/模型切换与分批补算成本**：
   - `halfvec(<dimensions>)` 限制维度范围 `64..4000`（HNSW 上限 `4000`）。修改 `dimensions` 会重建向量列与双局部 HNSW 索引；仅更换 `baseUrl` 或 `model` 也会自动清空旧 `embedding` 及 `embedding_profile` 防止跨模型向量混用。后台增量补算每轮最多处理 `8000` 分块（`16 * 500`）并在仍有待补算分块时自动续排下一批。

---

## 5. AI 交互方式与后续接入建议

- **写作与内容维护 AI**：`packages/mcp` 提供 `hybrid_search_blog` 工具（对应 `GET /api/admin/search/all`），持有 `content:read` 即可在写新文章、整理选题或答疑前执行关键词 + 向量混合检索，一次召回历史文章、草稿、动态与私密文档并获取 `pathname` / `headingAnchor` 以插入站内内链；增删改文章/草稿/动态/文档后服务端会自动增量同步分块与向量。
- **权限边界**：`/api/admin/search/status`、`/api/admin/search/reindex`、`/api/admin/search/test` 与 `/api/admin/setting/search*` 仍归属高危路由，仅 `admin:full` 与超管会话可访问；`GET /api/admin/search/all` 对 `content:read` Token 放行文章、动态、草稿与私密文档检索，并在服务端强制隔离 `mindmap`（仅 `admin:full` 可搜）。
