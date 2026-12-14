# 公开内容脱敏遮罩、全站隐私与加密文章（Public Mask & Privacy）

> 风险分级：**L3（`PublicMask` 与 `privateSite` 属于 `/api/admin/setting*` / `/meta/site` 高危或元信息配置）**。VanBlog 提供了三层完全不同维度的内容保护能力，用错层会导致「对外泄密」或「缓存全清」。

---

## 1. 是什么与三层能力对比

| 机制 | 作用范围 | 是否改动数据库原文 | 典型用途 |
| --- | --- | --- | --- |
| **公开内容脱敏（`PublicMask`）** | 仅在对外公开输出时动态替换敏感串 | ❌ 不改数据库原文（后台编辑器仍可见原文本） | 防止文章/评论/动态误贴 API Key、私钥、真实邮箱、公网 IP 到公网 |
| **单篇加密 / 隐藏文章** | 单篇文章维度 | — | `hidden: true` 仅从列表隐藏（知链接仍可看）；`private: true` + `password` 前台需输密码解锁 |
| **全站隐私模式（`privateSite`）** | 整个站点前台与公开 API | — | 个人私有笔记站，匿名访客必须登录 `vanblog_token` 才能看任何页面 |

---

## 2. 核心机制与代码位置

| 模块 | 代码路径 | 职责 |
| --- | --- | --- |
| 脱敏后台页 | [`packages/admin/src/pages/SystemConfig/tabs/PublicMask.jsx`](../../packages/admin/src/pages/SystemConfig/tabs/PublicMask.jsx) | 配置内置检测器、自定义规则、替换词、白名单，以及「预览 / 全站扫描」 |
| 脱敏控制器与规则模型 | [`packages/server/src/controller/admin/public-mask/public-mask.controller.ts`](../../packages/server/src/controller/admin/public-mask/public-mask.controller.ts)、[`types.ts`](../../packages/server/src/utils/publicMask/types.ts) | 规则校验、`preview`、`scan` 与保存后全站缓存刷新 |
| 全站隐私门禁 | [`packages/server/src/provider/private-site/`](../../packages/server/src/provider/private-site/private-site.provider.ts)、[`packages/website/proxy.ts`](../../packages/website/proxy.ts) | 校验 `vanblog_token` Cookie，未授权 307 跳转登录并强制 `no-store` |

---

## 3. 接口与规则契约

### 公开脱敏接口（`/api/admin/setting/public-mask`）

| Method | 路径 | 用途 |
| --- | --- | --- |
| `GET` | `/api/admin/setting/public-mask` | 获取当前 `setting` 与编译状态 `status`（`{ ok, active, version }`） |
| `PUT` | `/api/admin/setting/public-mask` | 校验并保存规则；成功后失效 `PublicMaskProvider` 并后台触发 `isrProvider.refreshForPublicMaskChange` |
| `POST` | `/api/admin/setting/public-mask/preview` | 用草稿或当前规则对传入 `text`（上限 200,000 字符）试跑，返回 `masked` 与 `hits` |
| `POST` | `/api/admin/setting/public-mask/scan` | 用草稿或当前规则**全站干跑扫描**，报告公开输出中哪些文章/页面会命中替换 |

### `PublicMaskSetting` 8 个内置检测器与默认值

当启用 `enabled: true` 时，默认开启全部 8 项内置检测器（`builtins`）：

1. `apiToken`：常见厂商密钥前缀（如 `sk-`、`ghp_`、`AKIA`、`AIza`、`hf_`、`xox`、`glpat-`、Stripe 密钥）
2. `privateKey`：PEM / OpenSSH / PGP 私钥块
3. `jwt`：JSON Web Token
4. `urlCredential`：URL 内的 `user:password@` 凭据
5. `bearer`：Authorization Bearer 与 Basic 认证头
6. `secretAssignment`：`password=...`、`api_key: ...`、`TOKEN=...` 等赋值形式
7. `email`：邮箱地址
8. `publicIp`：全球可路由的公网 IPv4/IPv6（**内网、回环与保留地址会自动保留不被误杀**）

- **默认替换文案**：`custom: '【已屏蔽】'`、`secret: '【已屏蔽的密钥】'`、`email: '【已屏蔽的邮箱】'`、`ip: '【已屏蔽的IP】'`（用全角括号防止干扰 Markdown 语法）。
- **默认内置白名单（`DEFAULT_PUBLIC_MASK_ALLOWLIST`）**：`git@github.com`、`git@gitlab.com`、`git@gitee.com`、`git@bitbucket.org`、`noreply@github.com`，以及常见公共 DNS（`1.1.1.1`、`8.8.8.8`、`114.114.114.114`、`119.29.29.29`、`223.5.5.5` 等）。
- **自定义规则限制（`PUBLIC_MASK_LIMITS`）**：最多 `500` 条规则；`keyword` 长度 `2–128`；`regex` 长度上限 `512`；替换文本最长 `16` 字符。

---

## 4. 安全边界与常见坑点

1. **白名单只豁免内置检测器，不豁免自定义规则**：`allowlist` 仅对上面 8 个内置检测器生效；你自己添加的 `keyword` / `regex` 自定义规则依然会替换白名单里的文本。
2. **保存规则触发的缓存风暴级别极高**：每次 `PUT /api/admin/setting/public-mask` 都会执行 `refreshForPublicMaskChange`——清空服务端公共数据缓存、触发 Cloudflare `purgeEverything`、并在后台重生成 `search-index`、`sitemap` 和 `rss` 后全量刷新 ISR。**务必先调 `POST /preview` 和 `POST /scan` 确认无误，再点保存。**
3. **不要只用 `hidden: true` 保护机密文章**：`hidden: true` 仅从首页/归档列表隐藏，任何猜到 URL `/post/<id>` 或 `/post/<pathname>` 的人仍可直接打开；真正需要防偷窥必须设置 `private: true` + `password`，或开启全站 `privateSite`。
4. **全站隐私模式与 CDN**：开启 `privateSite` 后，`packages/website/proxy.ts` 会自动下发 `Cache-Control: private, no-store, max-age=0` 与 `CDN-Cache-Control: no-store`，切勿在 Cloudflare Cache Rules 中强制覆盖 `no-store` 缓存隐私页面。

---

## 5. AI 交互方式与后续接入建议

- **发前脱敏预检（已开放 `content:write`）**：`POST /api/admin/setting/public-mask/preview` 已单独对 `content:write` Token 放行（MCP 工具：`preview_public_mask`）；后端会忽略调用方传入的临时 `setting` 覆盖、强制使用站内已保存规则试跑，并且不返回规则 ID/正则明细，只返回 `hasHits`、`hitCount`、`masked` 与命中区间位置，让写作 AI 发前自动自检而不泄露脱敏规则。
- **规则管理**：`GET/PUT /api/admin/setting/public-mask` 与全站 `scan` 仍仅限 `admin:full`；若需 AI 协助编写脱敏正则，推荐让 AI 输出 `PublicMaskRule` JSON 片段，由用户在 `/admin` 粘贴并点「扫描预览」后手动保存。
