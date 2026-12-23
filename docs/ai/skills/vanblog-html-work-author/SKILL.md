---
name: vanblog-html-work-author
description: 编写、嵌入与调试 VanBlog 单页 HTML 作品（contentFormat=html）和 Markdown html-preview 代码块，覆盖零外联沙箱限制、暗色背景注入策略、宿主色板变量与常见问题排查。
---

# SKILL: vanblog-html-work-author

> 用途：编写能在 VanBlog 前台（`HtmlArticleViewer` / `html-preview`）与后台（`HtmlArticleEditor` / `DocumentViewer` / Markdown 编辑器预览）一致渲染的 HTML 作品与交互演示片段，并正确处理暗色模式背景注入。

---

## 1. 沙箱架构与硬约束

所有 HTML 预览统一经由 `/sandbox/html-host` → `/sandbox/html-runner` 双层隔离沙箱执行（核心运行时在 `packages/website/utils/htmlSandbox.ts`）：

- **严格零外联 CSP**：
  - `connect-src 'none'`、`frame-src 'none'`、`object-src 'none'`、`form-action 'none'`、`base-uri 'none'`
  - `script-src 'unsafe-inline'`、`style-src 'unsafe-inline'`
  - `img-src data: blob:`、`font-src data:`、`media-src data: blob:`
- **必须自包含**：禁止引用外部 CDN 的 JS/CSS/字体/图片，禁止依赖 `fetch` / `XMLHttpRequest` / `WebSocket`；图片与字体请使用内联 SVG 或 `data:` URI。
- **普通代码块隔离**：只有显式标注语言为 `html-preview` 的围栏代码块才会升级为可交互沙箱卡片，普通 ```` ```html ```` 始终保持静态代码高亮。
- **安全边界**：切勿通过放宽 `sanitize.ts` 让正文原始 HTML 伪造 `data-vb-html-preview`；预览卡片只由 Markdown AST 阶段生成。

---

## 2. `html-preview` 围栏参数

支持的可选属性：

````markdown
```html-preview title="交互演示标题" height=420 dark="auto"
<!doctype html>
<html>
  ...
</html>
```
````

| 参数 | 取值 | 说明 |
| --- | --- | --- |
| `title` | 字符串（最长 120 字符） | 工具栏标题，支持单/双/无引号 |
| `height` | 正整数（px，自动钳制在 `180`–`2400`） | 固定初始舞台高度；未传时按内容自适应 |
| `dark` | `auto` / `base` / `invert` / `off`（大小写不敏感） | 控制暗色模式注入策略；非法值自动忽略并回退 `auto` |

---

## 3. 暗色模式注入机制与宿主色板变量

站点处于暗色模式时，沙箱默认按 `auto` 策略分层注入：

1. **宿主色板变量桥接**：前台通过 `readHostSandboxThemeTokens()` 读取主站变量并校验白名单（仅放行 hex 与 `rgb()`/`rgba()`）后，在沙箱根元素写入：
   - `--vb-bg`（默认 `#0b1120`）
   - `--vb-surface`（默认 `#111827`）
   - `--vb-ink`（默认 `#e2e8f0`）
   - `--vb-border`（默认 `rgba(148,163,184,0.24)`）
2. **最低层叠层暗色底座（`#vb-sandbox-base-theme`）**：
   - 置于 `<head>` 首位并使用 `@layer vb-sandbox-base { :where(html[data-theme="dark"]:not([data-vb-dark-adapt="invert"])) { ... } }`，只在根节点提供默认背景与文字色，避免覆盖作者自带主题及 `@layer` 规则。
   - `dark="off"` 时不写入该底座规则；若页面为明确亮底且无暗色样式，会将 `color-scheme` 恢复为 `light`，避免“白字白底”。
3. **自动检测与智能反色（`#vb-sandbox-dark-adapt`）**：
   - 仅当 `theme === 'dark'` 且 `darkAdapt === 'auto'` 时由 `applyTheme()` / `recheckAutoAdapt()` 调用 `sampleBgState()` 执行检测：
     - 采用保守“声明即跳过”策略：样式表只要声明了 `[data-theme="dark"]`（兼容引号与 `i`/`s` 修饰符）、`html.dark`、`body.dark`、`:root.dark` 或 `@media (prefers-color-scheme: dark)` 即跳过反色（哪怕 OS 为亮色导致媒体查询未生效）。因此**新建作品推荐使用 `html[data-theme="dark"]`** 而非仅依赖 `prefers-color-scheme`。
     - 通过 `getBgTransitionWaitMs()` 检查运行中的 `background-color` 过渡，有过渡时延迟复测而非全局禁用动画。
     - 优先采纳覆盖视口的不透明 `body` 背景，其次 `html`；均透明时有限下探 `body` 下可见非媒体块级容器（跳过零尺寸与完全透明占位节点），命中不透明亮色背景（`alpha >= 0.7` 且加权 RGB 亮度 `>= 0.72`）时启用 `data-vb-dark-adapt="invert"`。
     - 监听 `head`/`body` 动态样式变化（`MutationObserver` 防抖）和 `resize`，并在 `load` 后延迟复测一次，兼容异步挂载或响应式布局变化。
   - 反色规则采用 `filter: invert(1) hue-rotate(180deg)`，**仅**对 `img` 与 `video` 二次反转还原（不选 `canvas`，避免白底图表还原成白块；不选 `picture`，避免 `<picture><img></picture>` 被三重反转成底片）。
4. **工具栏手动覆盖**：暗色模式下卡片工具栏显示「智能暗色 / 还原原色」切换按钮，通过 `livePort` 原地切换，不重挂 iframe、不丢失交互状态；亮色模式自动隐藏。

---

## 4. 新建 HTML 作品推荐模板约定

推荐显式声明 `color-scheme: light dark` 与 `html[data-theme="dark"]`（可直接复用 `--vb-*` 变量与站点预设联动）：

```html
<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <style>
    :root {
      color-scheme: light dark;
      --bg: var(--vb-bg, #f8fafc);
      --panel: var(--vb-surface, #ffffff);
      --text: var(--vb-ink, #0f172a);
      --border: var(--vb-border, #e2e8f0);
    }
    html[data-theme="dark"] {
      --bg: var(--vb-bg, #0b1120);
      --panel: var(--vb-surface, #111827);
      --text: var(--vb-ink, #e2e8f0);
      --border: var(--vb-border, rgba(148, 163, 184, 0.24));
    }
    body { margin: 0; padding: 20px; background: var(--bg); color: var(--text); }
  </style>
</head>
<body>...</body>
</html>
```

> 写过 `html[data-theme="dark"]` 的作品不会被 `auto` 模式反色，可直接精准控制视觉配色。

---

## 5. 常见踩坑与排查

| 现象 | 原因 | 处理 |
| --- | --- | --- |
| 暗色下白底 HTML 未变暗 | 样式表命中了 `html.dark`/`data-theme="dark"`/`prefers-color-scheme: dark`，或使用了非常规渐变/背景图 | 点击工具栏「智能暗色」或设置 `dark="invert"` |
| 白底 Canvas 图表不想被反色 | `auto` 按页面背景触发了反色且不二次反转 `canvas` | 为该块显式加 `dark="base"` 或 `dark="off"` |
| 仅带 `.dark-card` 类名误判？ | 当前检测器已限定 `html.dark`/`body.dark`/`:root.dark`，不会匹配普通 `.dark-*` 类 | 若仍未反色，检查是否有其他暗色规则或深底背景 |
| 改完 `htmlSandbox.ts` 后 `18080` 仍返回旧脚本 | `app/sandbox/html-runner/route.ts` 为 `force-static`，`next dev` 进程可能缓存旧响应 | `curl --noproxy '*' -sS http://127.0.0.1:18080/sandbox/html-runner \| grep -o 'vb-sandbox-base-theme'` 核实；若为空，重启前台 dev 进程 |
| 后台 `HtmlArticleEditor` 暗色下露出白框 | 检查 `.vb-html-article-editor.dark .vb-html-editor-frame-shell` 是否被覆盖为 `#ffffff` | 保持 `#0b1120` 或与暗色舞台一致 |
