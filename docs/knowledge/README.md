# 后台子系统知识库（AI 认知与操作手册）

本目录专门解决两个问题：
1. **让 AI 直接读懂后台所有复杂和偏门模块**：很多功能平时不常点到（如协作者、图床双保险水印、私密文档树、自定义页面 CSP、公开内容脱敏遮罩、阿里云盘自动备份、流水线沙箱等），AI 读完本目录对应文档即可准确回答原理、排查问题并给出安全操作步骤，无需盲猜。
2. **为后续扩大 AI 自动化范围定边界**：每个子系统先按破坏半径归入 L1 / L2 / L3，再明确当前 API Token 能否操作、需要什么前置条件或后续应如何封装成 `SKILL.md`。

---

## 1. AI 读取顺序建议

当你或 AI 要了解、排查或操作 `/admin/` 某个后台功能时，建议按以下两步读取：
1. 先看 [`docs/ai/README.md`](../ai/README.md) 确认当前 AI 使用哪种接入通道（MCP 工具/资源 vs HTTP Skill）及所持 Token 的 Scopes。
2. 再打开下方对应子系统的知识手册，确认**核心接口、默认开关、缓存/重启副作用与权限红线**。

---

## 2. AI 操作后台的三层风险模型

| 层级 | 定义 | 接入方式 | 代表模块 |
| --- | --- | --- | --- |
| **L1：MCP 直接操作** | 日常内容与互动操作，可逆或影响局限在单篇内容 | `packages/mcp` 工具 + 默认 4 项 Scoped Token | 文章与修订历史、草稿与定时发布、动态、私密文档、图床上传/查询、评论审核回复 |
| **L2：Skill + 知识文档操作** | 结构、元数据或外观配置，不执行任意代码，但需遵守字段契约与预览流程 | `docs/knowledge/<module>.md` + 标准 `SKILL.md` + 显式范围 Token（如 `meta:write`） | 分类标签、友链菜单、关于页、风格工作台（`styleConfig` 预览与配置） |
| **L3：人机协同 / 沙箱受控** | 涉及服务端代码执行、全库导入清空、同源 JS、账号或网关配置 | 由 AI **只读诊断或生成配置/脚本草案**，人工审阅后在后台执行；禁止给常规写作 Token 授 `admin:full` | 流水线（Pipeline）、协作者、自定义页面、内容脱敏遮罩、全站备份、Caddy/ISR |

---

## 3. 子系统知识文档总览（已全部落盘）

| 子系统 | 知识文档 | 状态 | 风险层级 | 何时读这篇 |
| --- | --- | --- | --- | --- |
| 流水线（Pipeline） | [`pipeline.md`](./pipeline.md) | ✅ 已就绪（已支持 `pipeline:read` / `pipeline:draft`） | L3 | 配置事件钩子脚本、排查 `sandbox-preload` 禁用项或使用 `pipeline:read`/`pipeline:draft` 让 AI 诊断与保存禁用态草稿 |
| 协作者与权限体系 | [`collaborator.md`](./collaborator.md) | ✅ 已就绪 | L3 | 添加/修改协作者、核对 11 项权限码与关联路由，或排查为何改协作者导致全员掉线 |
| 图床、压缩水印与扫描 | [`media-and-storage.md`](./media-and-storage.md) | ✅ 已就绪 | L1 / L2 | 切换本地/PicGo 图床、排查水印双保险/WebP 压缩、扫描文章外链或导出图片 |
| 私密文档与思维导图 | [`documents-and-mindmap.md`](./documents-and-mindmap.md) | ✅ 已就绪 | L1 / L2 | 使用个人树形私密知识库（可走 `content:read/write` HTTP API）、草稿互转或管理 MindElixir 导图 |
| 自定义页面与代码托管 | [`custom-pages.md`](./custom-pages.md) | ✅ 已就绪 | L3 | 在 `/c/*` 或 `/custom/*` 托管独立静态页/多文件小站，排查 Caddy CSP 拦截内联 `<script>` |
| 脱敏遮罩、全站隐私与加密 | [`public-mask-and-privacy.md`](./public-mask-and-privacy.md) | ✅ 已就绪 | L3 | 防敏感密钥/邮箱/IP 误发布、使用 `content:write` 发前脱敏预检（`preview_public_mask`）、对比全站隐私与文章加密 |
| 备份、阿里云盘与迁移 | [`backup-and-migration.md`](./backup-and-migration.md) | ✅ 已就绪 | L3 | 全站导出/异步导入、配置 `VANBLOG_BACKUP_ENCRYPTION_KEY`、阿里云盘自动同步与旧版迁移 |
| 原生评论与内置 AI 打标 | [`comments-and-ai-tagging.md`](./comments-and-ai-tagging.md) | ✅ 已就绪 | L1 / L2 | 评论审核/通知测试，或对比「内置 AI 打标」与「外部 AI 直接走 MCP 整理标签」 |
| 风格工作台、ISR 与扩展 | [`style-and-customization.md`](./style-and-customization.md) | ✅ 已就绪 | L2 / L3 | 使用 `meta:write` 管友链/菜单、`nav:write` 管 `/nav` 工具箱、调风格工作台预览、避开 `PUT /api/admin/isr` 重启前台坑 |
| 站内混合搜索与向量检索 | [`search.md`](./search.md) | ✅ 已就绪 | L3 | 配置 PostgreSQL 16 + `pgvector` 语义检索、中文预分词机制、排查降级与可见性/脱敏隔离 |

---

## 4. 新增或扩充知识文档的标准模板

后续新增子系统手册时，统一按以下 5 节编写，保持与现有 10 篇文档一致：

```markdown
# <子系统名称>（<英文名>）

> 风险分级：<L1/L2/L3 与所需权限>

## 1. 是什么与解决什么问题
## 2. 核心机制与代码位置
## 3. 接口与数据契约
## 4. 安全边界与常见坑点
## 5. AI 交互方式与后续接入建议
```
