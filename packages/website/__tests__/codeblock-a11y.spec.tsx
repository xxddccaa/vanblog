// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const copyMock = vi.fn();
const toastSuccessMock = vi.fn();

vi.mock("copy-to-clipboard", () => ({
  default: (...args: unknown[]) => copyMock(...args),
}));

vi.mock("react-hot-toast", () => ({
  default: {
    success: (...args: unknown[]) => toastSuccessMock(...args),
  },
}));

describe("code block keyboard accessibility", () => {
  beforeEach(() => {
    copyMock.mockReset();
    toastSuccessMock.mockReset();
    document.body.innerHTML = "";
  });

  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("emits semantic button elements with ARIA state attributes for copy, wrap, and toggle controls", async () => {
    const { renderMarkdownToHtml } = await import("../utils/renderMarkdown");
    const { enhanceCodeBlocks } = await import(
      "../components/Markdown/codeBlock"
    );

    const longBlock = Array.from({ length: 24 }, (_, idx) => `echo ${idx}`).join(
      "\n",
    );
    document.body.innerHTML = renderMarkdownToHtml(
      `\`\`\`bash\n${longBlock}\n\`\`\``,
    );

    const copyBtn = document.querySelector(".code-copy-btn") as HTMLElement;
    const wrapBtn = document.querySelector(".code-wrap-btn") as HTMLElement;
    const toggleBtn = document.querySelector(".code-toggle-btn") as HTMLElement;

    expect(copyBtn.tagName).toBe("BUTTON");
    expect(wrapBtn.tagName).toBe("BUTTON");
    expect(toggleBtn.tagName).toBe("BUTTON");
    expect(copyBtn.getAttribute("type")).toBe("button");
    expect(wrapBtn.getAttribute("type")).toBe("button");
    expect(toggleBtn.getAttribute("type")).toBe("button");
    expect(copyBtn.getAttribute("aria-label")).toBe("复制代码");

    const cleanup = enhanceCodeBlocks(document.body);

    expect(wrapBtn.getAttribute("aria-pressed")).toBe("true");
    expect(wrapBtn.getAttribute("aria-label")).toBe("取消自动换行");
    expect(toggleBtn.getAttribute("aria-expanded")).toBe("false");
    expect(toggleBtn.getAttribute("aria-label")).toBe("展开代码");

    wrapBtn.click();
    expect(wrapBtn.getAttribute("aria-pressed")).toBe("false");
    expect(wrapBtn.getAttribute("aria-label")).toBe("自动换行");

    toggleBtn.click();
    expect(toggleBtn.getAttribute("aria-expanded")).toBe("true");
    expect(toggleBtn.getAttribute("aria-label")).toBe("收起代码");

    copyBtn.click();
    expect(copyMock).toHaveBeenCalledTimes(1);
    expect(copyMock.mock.calls[0][0]).toContain("echo 0");
    expect(toastSuccessMock).toHaveBeenCalledTimes(1);

    cleanup();
  });

  it("supports Enter and Space keydown fallback on cached legacy non-button controls and cleans up", async () => {
    const { enhanceCodeBlocks } = await import(
      "../components/Markdown/codeBlock"
    );

    document.body.innerHTML = `
      <div class="code-block-wrapper">
        <div class="header-right">
          <div class="code-copy-btn" role="button" tabindex="0" aria-label="复制代码"></div>
          <div class="code-wrap-btn code-wrap-enabled" role="button" tabindex="0" aria-label="取消自动换行"></div>
          <div class="code-toggle-btn" role="button" tabindex="0" aria-label="展开代码"></div>
        </div>
        <div class="code-content-wrapper code-wrap-enabled">
          <pre><code>hello world</code></pre>
        </div>
      </div>
    `;

    const cleanup = enhanceCodeBlocks(document.body);
    const wrapBtn = document.querySelector(".code-wrap-btn") as HTMLElement;
    const copyBtn = document.querySelector(".code-copy-btn") as HTMLElement;

    wrapBtn.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
    );
    expect(wrapBtn.getAttribute("aria-pressed")).toBe("false");

    wrapBtn.dispatchEvent(
      new KeyboardEvent("keydown", { key: " ", bubbles: true }),
    );
    expect(wrapBtn.getAttribute("aria-pressed")).toBe("true");

    copyBtn.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
    );
    expect(copyMock).toHaveBeenCalledWith("hello world");

    cleanup();

    wrapBtn.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
    );
    expect(wrapBtn.getAttribute("aria-pressed")).toBe("true");
  });
});
