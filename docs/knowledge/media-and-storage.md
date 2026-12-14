# 图床、图片压缩水印与外链扫描（Media & Storage）

> 风险分级：**上传/查询 L1（`media:upload` + MCP 已覆盖）；配置/扫描/导出/删除 L2–L3**。本文说明 VanBlog 本地与 PicGo 图床的切换逻辑、WebP 自动压缩、水印双保险开关、MD5 去重与外链回收扫描。

---

## 1. 是什么与解决什么问题

VanBlog 后台「图片管理」（[`packages/admin/src/pages/Static/img/`](../../packages/admin/src/pages/Static/img/index.tsx)）与「系统设置 → 图床设置」（[`ImgTab.jsx`](../../packages/admin/src/pages/SystemConfig/tabs/ImgTab.jsx)）负责统一托管文章配图与 Favicon：支持本地存储或通过 PicGo 转存第三方对象存储，并可在上传链路自动转码 WebP、叠加文字水印以及按文章内容反向扫描外链入库。

---

## 2. 核心机制与代码位置

| 层次 | 路径 | 职责 |
| --- | --- | --- |
| 图片控制器 | [`packages/server/src/controller/admin/img/img.controller.ts`](../../packages/server/src/controller/admin/img/img.controller.ts) | 上传、列表、扫描、导出压缩包与删除 |
| 静态资源引擎 | [`packages/server/src/provider/static/static.provider.ts`](../../packages/server/src/provider/static/static.provider.ts) | 二进制格式校验、水印、WebP 转换、MD5 去重与 PicGo 分发 |
| 设置类型与默认值 | [`packages/server/src/types/setting.dto.ts`](../../packages/server/src/types/setting.dto.ts) | 定义 `StaticSetting` 与 `defaultStaticSetting` |
| 图床配置接口 | [`packages/server/src/controller/admin/setting/setting.controller.ts`](../../packages/server/src/controller/admin/setting/setting.controller.ts) | `GET/PUT /api/admin/setting/static` |

### 上传处理流水线（`StaticProvider.upload`）

1. **二进制魔数校验**：通过 `safeImageSize(buffer)` 验证真实图片头，仅允许 `PNG`、`JPG`、`JPEG`、`WEBP`、`GIF`、`BMP`、`ICO`，伪造扩展名直接返回 HTTP `400`。
2. **双保险水印**：仅当请求参数 `withWaterMark=true` **且**后台配置 `static.enableWaterMark=true`，且图片非 `gif` 时才绘制水印（优先使用查询参数 `waterMarkText`，缺省用设置中的文本）。这样可防止 Favicon 或表单头像误打水印。
3. **WebP 压缩**：默认开启（`enableWebp: true`），依赖容器内 `cwebp` 命令；`skipCompress=true` 可跳过单次压缩。
4. **MD5 去重（`sign`）**：对处理后的字节流计算 MD5 作为唯一签名 `sign`；若已存在同一签名记录则直接复用既有路径（`isNew: false`）。
5. **存储落盘**：`storageType: 'local'`（默认）写入站点静态目录并返回 `/static/img/<file>`；`storageType: 'picgo'` 则调用 PicGo 配置上传并返回图床外链。

---

## 3. 接口与数据契约

### 后台 HTTP 接口（`/api/admin/img` 与 `/api/admin/setting/static`）

| Method | 路径 | 所需 Token Scope | 用途 |
| --- | --- | --- | --- |
| `POST` | `/api/admin/img/upload` | `media:upload` | Multipart 上传图片（字段名 `file`）；可选查询参数 `favicon`、`withWaterMark`、`waterMarkText`、`skipCompress` |
| `GET` | `/api/admin/img` | `media:upload` | 分页获取图床列表（`page`、`pageSize` 上限 100） |
| `GET` | `/api/admin/img/all` | `media:upload` | 获取全部图片元数据 |
| `POST` | `/api/admin/img/scan` | `admin:full` | 扫描文章中的图片链接并补全媒体记录 |
| `POST` | `/api/admin/img/export` | `admin:full` | 打包导出全部图片文件 |
| `GET` | `/api/admin/img/export/download?name=...` | `admin:full` | 下载导出产物（强制 `Cache-Control: no-store`） |
| `DELETE` | `/api/admin/img/:sign` | 协作者 `img:delete` 或 `admin:full` | 按 MD5 签名删除单张图片 |
| `DELETE` | `/api/admin/img/all/delete` | `admin:full` | **高危**：清空全部图床图片 |
| `GET` / `PUT` | `/api/admin/setting/static` | `admin:full` | 读取或更新 `StaticSetting` |

### `StaticSetting` 默认值

```json
{
  "storageType": "local",
  "picgoConfig": null,
  "enableWaterMark": false,
  "enableWebp": true,
  "waterMarkText": null,
  "picgoPlugins": null
}
```

---

## 4. 安全边界与常见坑点

1. **为什么传了 `withWaterMark=true` 还是没水印？**：必须同时满足后台「图床设置」打开 `enableWaterMark` 且填写了非空 `waterMarkText`（除非请求单独传了 `waterMarkText`），且不能是 GIF。
2. **上传格式校验**：`packages/mcp` 的 `upload_image` 与服务端 `StaticProvider.getAllowedImageMeta()` 均严格只允许位图格式（`PNG/JPG/JPEG/WEBP/GIF/BMP/ICO`），`.svg` / `.avif` 会在本地和服务端拦截报错。
3. **相对路径写入优先**：使用本地图床时，上传返回 `/static/img/...` 相对路径，写入 Markdown 时**不要硬编码域名**，确保换域名或本地 `18080`/`8020` 预览时图片都能加载。
4. **清理与扫描权限隔离**：常规 AI Token（仅含 `media:upload`）故意**无权**执行 `DELETE /api/admin/img*`、`POST /scan` 与 `export`，避免误删全站文章引用图片。

---

## 5. AI 交互方式与后续接入建议

- **当前可用（MCP & HTTP）**：AI 已有 [`upload_image` 和 `list_images`](../ai/mcp.md) 工具（对应 `POST /api/admin/img/upload` 与 `GET /api/admin/img*`），可上传本地图片、按 `withWaterMark` / `skipCompress` 控制水印与压缩、复用已有图片，并结合 `list_articles` / `get_article` 交叉比对出未被引用的孤儿图 `sign` 清单供人工在后台核对删除（`DELETE /api/admin/img*` 仍保持高危隔离）。
