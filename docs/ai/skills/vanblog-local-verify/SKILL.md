---
name: vanblog-local-verify
description: 核实 VanBlog 当前本机开发环境（18080 与 8020 区分），并按防卡死命令运行前后台单元测试、TypeScript 检查、生产构建与关键接口验活。
---

# SKILL: vanblog-local-verify

> 用途：在修改代码后先确认当前机器实际运行的开发环境，再快速跑完测试、类型检查、构建与入口验收，避免误套错误环境指令或触发 Vitest watch 模式挂死。环境详情见 [`docs/dev/local-dev.md`](../../../dev/local-dev.md) 与 [`docs/dev/test-env-8020.md`](../../../dev/test-env-8020.md)。

---

## 1. 第一步：先核实实际开发环境（严禁凭记忆猜端口）

```bash
ss -tlnp 2>/dev/null | grep -E ':(18080|8020|3000|3001|3002)\b' || true
ps aux | grep -E '(host-website|next|caddy|guard\.mjs|native-dev)' | grep -v grep
```

- **看到 `18080`（`native:dev` / `host:dev` / Docker `18080` / `vanblog-dsw-dev`）**：先读 [`docs/dev/local-dev.md`](../../../dev/local-dev.md)。不要向用户给出 `8020` 容器重启指令。
- **看到 `8020`（`test-env-vanblog-vanblog-1`）**：先读 [`docs/dev/test-env-8020.md`](../../../dev/test-env-8020.md)。严禁覆盖 `test-env-vanblog/docker-compose.all-in-one.latest.yml`；`pnpm build:server` 与 `pnpm build:website` 重建后必须 `restart vanblog`（`admin` 挂载陈旧返回 `403` 时也需重启），重启后验证前台 `/_next/static/**` 资源返回 `200`。

---

## 2. 防卡死测试与类型检查命令

> 本地测试与构建不依赖外网，**不需要**走 `127.0.0.1:10826` 代理；只有 `git fetch` / `git push` GitHub 时才需要走代理。

### 前台（`@vanblog/theme-default`）

`packages/website/package.json` 的 `"test"` 是 `"vitest"`（v0.29.2）。用 `pnpm --filter @vanblog/theme-default test -- --run` 在失败用例后仍可能进入 watch 模式挂住等待按键。**必须显式使用 `exec vitest run`**：

```bash
# 定向单测
pnpm --filter @vanblog/theme-default exec vitest run __tests__/html-sandbox.spec.ts __tests__/html-sandbox-theme.spec.ts

# 全量单测 + 类型检查
pnpm --filter @vanblog/theme-default exec tsc --noEmit && pnpm --filter @vanblog/theme-default exec vitest run
```

### 后台（`@vanblog/admin`）

```bash
pnpm --filter @vanblog/admin exec vitest run src/components/HtmlArticleEditor/index.test.tsx src/components/Editor/plugins/htmlPreview.test.ts
pnpm --filter @vanblog/admin tsc
```

### 生产构建

```bash
pnpm build:website && pnpm build:admin
```

---

## 3. 编写 `jsdom` 单测的已知陷阱

- **避免多次调用 `document.write()`**：在 Vitest 的 `jsdom` 环境中，连续对同一个 `document` 调用 `document.open(); document.write(html); document.close();` 会残留前序用例的 `document.styleSheets`，导致“单跑通过、连跑失败”。改用 `new DOMParser().parseFromString(html, 'text/html')` 并通过 `document.head.innerHTML = ''` / `document.body.innerHTML = ''` + `document.importNode(...)` 重置文档。
- **清理 `window` 事件监听器**：测试内向 `window` 挂监听器时，用 `vi.spyOn(window, 'addEventListener')` 记录并在 `finally` 中逐个 `removeEventListener`，防止跨用例串扰。

---

## 4. `18080` 运行态验活（含静态路由缓存排查）

修改路由或 `force-static` 产物（如 `/sandbox/html-runner`）后，用 `--noproxy '*'` 直接确认运行中的服务是否已加载新代码：

```bash
curl --noproxy '*' -sS -o /dev/null -w 'front %{http_code}\n' http://127.0.0.1:18080/
curl --noproxy '*' -sS -o /dev/null -w 'admin %{http_code}\n' http://127.0.0.1:18080/admin/
curl --noproxy '*' -sS http://127.0.0.1:18080/sandbox/html-runner | grep -o 'vb-sandbox-base-theme' | head -n 1
```

若接口返回的仍是旧内容（常见于运行多天的 `next dev` 对 `export const dynamic = 'force-static'` 路由留有缓存），需重启前台 dev 进程后再做浏览器人工验收。

---

## 5. Git 同步前自检

1. `git status -s && git diff --stat` 确认未误改无关文件、未提交临时产物。
2. 确认新增代码、注释、日志与测试为纯英文（面向用户的中文 UI 文案与中文文档除外）。
3. Commit 信息与正文按仓库规则保持干净，不添加多余签名尾注；推送 GitHub 时使用本机 `127.0.0.1:10826` 代理。
