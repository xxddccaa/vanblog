# 全站备份、阿里云盘自动备份与数据迁移（Backup & Migration）

> 风险分级：**L3（最高危：涉及全站库表导入、清空与加密凭据，严禁普通 AI Token 访问）**。本文说明手动导出导入、异步导入任务、备份加密密钥、阿里云盘定时同步与旧版迁移机制。

---

## 1. 是什么与解决什么问题

VanBlog 提供了两套备份与迁移能力：
1. **手动全站导出 / 导入 / 清库**（`系统设置 → 备份与迁移`，[`Backup.jsx`](../../packages/admin/src/pages/SystemConfig/tabs/Backup.jsx)、[`migrate.tsx`](../../packages/admin/src/pages/SystemConfig/tabs/migrate.tsx)）：用于跨服务器迁移、版本大升级前快照以及从旧版 MongoDB 备份文件导入。
2. **自动定时备份与阿里云盘同步**（`系统设置 → 自动备份`，[`AutoBackup.jsx`](../../packages/admin/src/pages/SystemConfig/tabs/AutoBackup.jsx)）：按固定时间自动落盘本地备份并清理超期旧文件，可选调用阿里云盘 CLI 同步到网盘目录。

---

## 2. 核心机制与代码位置

| 模块 | 代码路径 | 职责 |
| --- | --- | --- |
| 手动备份控制器 | [`packages/server/src/controller/admin/backup/backup.controller.ts`](../../packages/server/src/controller/admin/backup/backup.controller.ts) | `export`、`import`、`import/status/:jobId`、`clear-all` |
| 自动备份控制器 | [`packages/server/src/controller/admin/auto-backup/auto-backup.controller.ts`](../../packages/server/src/controller/admin/auto-backup/auto-backup.controller.ts) | 定时配置校验、手动触发、历史文件列表与阿里云盘登录状态 |
| 备份核心逻辑 | [`packages/server/src/provider/backup/backup.provider.ts`](../../packages/server/src/provider/backup/backup.provider.ts) | JSON/加密备份解析、后台异步导入任务与全量结构化表重建 |
| 旧版迁移兼容 | `packages/server/src/provider/mongo-backup/` | 解析历史 MongoDB 导出结构并兼容导入 PostgreSQL |

---

## 3. 接口与配置契约

### 手动备份接口（`/api/admin/backup`）

| Method | 路径 | 用途 |
| --- | --- | --- |
| `GET` | `/api/admin/backup/export` | 导出全站数据备份（自动剔除或脱敏敏感凭证，支持加密） |
| `POST` | `/api/admin/backup/import` | Multipart 上传备份文件；启动后台异步导入任务并返回 `jobId` |
| `GET` | `/api/admin/backup/import/status/:jobId` | 轮询大备份异步导入进度与结果摘要 |
| `POST` | `/api/admin/backup/clear-all` | **极高危**：清空全站全部业务数据 |

### 自动备份接口（`/api/admin/auto-backup`）与校验规则

| Method | 路径 | 用途 |
| --- | --- | --- |
| `GET` / `PUT` | `/api/admin/auto-backup/setting` | 读取或更新自动备份策略，并重排定时任务 |
| `POST` | `/api/admin/auto-backup/trigger` | 立即手动触发一次自动备份 |
| `GET` | `/api/admin/auto-backup/files` | 查看本地已生成的自动备份文件列表 |
| `GET` | `/api/admin/auto-backup/aliyunpan/status` | 检查容器内阿里云盘授权状态（`aliyunpan` 相关路由） |

`PUT /api/admin/auto-backup/setting` 严格校验字段格式：
- `enabled`：boolean
- `backupTime`：24 小时制 `HH:mm`（正则 `^(?:[01]\d|2[0-3]):[0-5]\d$`）
- `retentionCount`：整数 `1` 到 `365`（保留备份份数）
- `aliyunpan`：`{ enabled: boolean, syncTime: 'HH:mm', localPath: string, panPath: string }`

---

## 4. 安全边界与常见坑点

1. **备份加密密钥绝不混用共享密钥**：容器通过环境变量 `VANBLOG_BACKUP_ENCRYPTION_KEY` 或 Docker secret 文件 `/run/secrets/vanblog/backup-encryption.key` 配置备份加密口令；系统**故意不回退**读取内部共享密钥 `VANBLOG_SHARED_SECRET` / `WALINE_JWT_TOKEN`。
2. **阿里云盘凭证持久化目录**：阿里云盘登录态保存在容器内 `/home/vanblog/.config/aliyunpan`，Compose 已将其映射到宿主机卷（参考 `docker-compose.yml`），不要把该目录删掉否则每次重启都需要重新扫码授权。
3. **API Token 导入导出注意**：`backup.provider.ts` 在导出与导入时对 API Token 做脱敏处理；跨站迁移后，外部 AI 客户端使用的 Scoped API Token 需要重新检查或在后台重新颁发。
4. **全量导入的异步模式**：数据量较大时 `POST /api/admin/backup/import` 不会同步阻塞等到全部写完，需通过返回的 `jobId` 轮询 `GET /api/admin/backup/import/status/:jobId` 确认完成。

---

## 5. AI 交互方式与后续接入建议

- **绝对禁止自动化清库与覆盖导入**：`/api/admin/backup*` 与 `/api/admin/auto-backup*` 属于 `HIGH_RISK_ROUTE_PREFIXES` 与 `superAdminOnlyRoutePrefixes`，`packages/mcp` 永不注册此类工具。
- **AI 可协助的安全事项**：协助人工编写迁移检查清单、核对 `.env` 中 `VANBLOG_BACKUP_ENCRYPTION_KEY` 与 volume 挂载配置，或在迁移后通过只读 MCP 工具 `list_articles` / `list_categories_and_tags` 核验文章条数是否完整。
