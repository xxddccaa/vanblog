# 自定义页面与静态代码托管（CustomPage）

> 风险分级：**L3（高危 / 需超级管理员 `admin:full`）**。该模块允许直接在博客主域名下创建和托管任意 HTML/CSS/JS 单页或文件夹静态站点，因同源脚本可执行权限，必须严格隔离普通 AI Token。

---

## 1. 是什么与解决什么问题

当你希望在个人博客域名下挂一个脱离博客统一模板的独立页面（例如作品集展示页、互动小工具、活动落地页、纯静态多文件站点），而不想改动 `packages/website` 的 Next.js 源码重新构建镜像时，可以通过后台「自定义页面」与在线代码编辑托管它们，前台通过 `/c/*` 或 `/custom/*` 访问。

---

## 2. 核心机制与代码位置

| 层次 | 路径 | 职责 |
| --- | --- | --- |
| 后台管理页 | [`packages/admin/src/pages/CustomPage/index.jsx`](../../packages/admin/src/pages/CustomPage/index.jsx)、[`packages/admin/src/pages/Code/index.tsx`](../../packages/admin/src/pages/Code/index.tsx) | 自定义页面列表、单文件编辑器与文件夹静态资源管理 |
| 后台接口 | [`packages/server/src/controller/admin/customPage/customPage.controller.ts`](../../packages/server/src/controller/admin/customPage/customPage.controller.ts) | 增删改页面元信息、创建目录/文件、上传文件并触发全站 ISR |
| 前台公开控制器 | [`packages/server/src/controller/customPage/customPage.controller.ts`](../../packages/server/src/controller/customPage/customPage.controller.ts) | 响应 `/c/*` 与 `/custom/*` 请求 |
| 网关转发 | [`docker/caddy/Caddyfile`](../../docker/caddy/Caddyfile) | 将 `/c/*` 与 `/custom/*` 直接反代至 `server:3000` |

---

## 3. 接口与数据契约

### 后台 HTTP 接口（`/api/admin/customPage`）

| Method | 路径 | 用途 |
| --- | --- | --- |
| `GET` | `/api/admin/customPage/all` | 获取全部自定义页面清单 |
| `GET` | `/api/admin/customPage?path=...` | 按路径查询单个自定义页面详情 |
| `POST` | `/api/admin/customPage` | 创建自定义页面记录 |
| `PUT` | `/api/admin/customPage` | 更新自定义页面内容或配置 |
| `DELETE` | `/api/admin/customPage?path=...` | 删除自定义页面 |
| `GET` | `/api/admin/customPage/folder?path=...` | 列出多文件自定义页面目录内容 |
| `GET` | `/api/admin/customPage/file?path=...&key=...` | 读取目录中指定文件内容 |
| `POST` | `/api/admin/customPage/folder?path=...&subPath=...` | 新建子目录 |
| `POST` | `/api/admin/customPage/file?path=...&subPath=...` | 新建文件 |
| `PUT` | `/api/admin/customPage/file` | 更新文件文本内容（`{ pathname, filePath, content }`） |
| `POST` | `/api/admin/customPage/upload?path=...&name=...` | Multipart 上传静态资源文件到指定自定义页面目录 |

---

## 4. 安全边界与常见坑点

1. **为什么自定义页面里的内联 `<script>` 跑不起来？**：Caddy 默认响应头设置了严格的 CSP（`script-src 'self'`，**不含 `'unsafe-inline'`**，见 [`docker/caddy/Caddyfile`](../../docker/caddy/Caddyfile)）。如果在自定义 HTML 里直接写 `<script>alert(1)</script>` 或 `onclick="..."`，会被浏览器拦截。**正确做法**是将页面建为文件夹形式，把 JS 写成同目录下的独立 `.js` 文件并通过 `<script src="./app.js"></script>` 引入。
2. **每次改动都会触发全站 ISR**：`POST/PUT` 自定义页面、新建目录或上传文件都会调用 `isrProvider.activeAll(...)` 重新触发页面与产物刷新，避免高频脚本循环写入文件。
3. **高危权限隔离**：因 `/c/*` 与博客后台 `/admin/` 处于同一主域名（Origin）下，任何可在该域执行的自定义 JS 都存在同源风险。因此 `/api/admin/customPage*` 被列入 `superAdminOnlyRoutePrefixes` 与 `HIGH_RISK_ROUTE_PREFIXES`，**协作者与常规 AI Token 均无权访问（返回 `403`）**。

---

## 5. AI 交互方式与后续接入建议

- **推荐工作流（人工审核上线）**：让 AI 在本地仓库或临时工作区为你编写独立的 HTML/CSS/外置 JS 文件（并提示它遵守 `script-src 'self'`、避免内联脚本），你审阅无误后再在后台「自定义页面」粘贴或打包上传。
- **不建议直接赋予写权限**：除非后续部署单独的隔离二级域名托管静态页，否则不建议对自动化写作 Token 开放 `customPage` 写入权限。
