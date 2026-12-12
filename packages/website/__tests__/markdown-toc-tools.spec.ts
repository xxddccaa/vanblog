// @vitest-environment jsdom
import gfm from "@bytemd/plugin-gfm";
import { getProcessor } from "bytemd";
import { describe, expect, it } from "vitest";

import { customContainer } from "../components/Markdown/customContainer";
import { extendedSyntaxPlugin } from "../components/Markdown/extendedSyntax";
import { Heading } from "../components/Markdown/heading";
import { configureMarkdownSanitizeSchema } from "../components/Markdown/sanitize";
import { getEl, parseNavStructure, type NavItem } from "../components/MarkdownTocBar/tools";

describe("markdown toc tools", () => {
  it("parses headings from the provided markdown instead of stale DOM headings", () => {
    document.body.innerHTML = `
      <div class="markdown-body">
        <h1>Home Preview Card Heading</h1>
        <h2>Another Card Heading</h2>
      </div>
    `;

    const items = parseNavStructure([
      "# 🌟 一级总览：舒适高对比度的阅读体验",
      "",
      "## ✨ 二级章节：排版层次与语义配色",
      "",
      "```bash",
      "# comment inside fenced code must be ignored",
      "```",
    ].join("\n"));

    expect(items.map((item) => item.text)).toEqual([
      "🌟 一级总览：舒适高对比度的阅读体验",
      "✨ 二级章节：排版层次与语义配色",
    ]);
  });

  it("finds headings whose data-id contains quotes without throwing", () => {
    document.body.innerHTML = `
      <div class="markdown-body">
        <h4
          class="markdown-heading"
          data-id='-v "$HOST_MODEL_PATH":"$CONTAINER_MODEL_PATH":ro'
          id='-v "$HOST_MODEL_PATH":"$CONTAINER_MODEL_PATH":ro'
        >
          -v "$HOST_MODEL_PATH":"$CONTAINER_MODEL_PATH":ro
        </h4>
      </div>
    `;

    const item: NavItem = {
      index: 0,
      level: 4,
      listNo: "1",
      text: '-v "$HOST_MODEL_PATH":"$CONTAINER_MODEL_PATH":ro',
    };

    const el = getEl(item, [item]);

    expect(el).toBeInstanceOf(HTMLElement);
    expect(el?.textContent).toContain("$HOST_MODEL_PATH");
  });

  it("supports Setext headings, raw HTML headings, and headings inside directive blocks without misreading thematic breaks", () => {
    const items = parseNavStructure([
      "Setext Main Title",
      "=================",
      "",
      "Paragraph before thematic break.",
      "",
      "---",
      "",
      ":::note Callout",
      "## Inside Directive",
      ":::",
      "",
      "<h3>Raw HTML Subheading</h3>",
      "",
      "Setext Subheading",
      "---",
    ].join("\n"));

    expect(items.map((item) => ({ level: item.level, text: item.text }))).toEqual([
      { level: 1, text: "Setext Main Title" },
      { level: 2, text: "Inside Directive" },
      { level: 3, text: "Raw HTML Subheading" },
      { level: 2, text: "Setext Subheading" },
    ]);
  });

  it("ignores HTML heading tags inside inline code spans while keeping code inside real headings", () => {
    expect(parseNavStructure("Inline `<h2>Not Heading</h2>` and ``<h3>Also Not</h3>`` here.")).toEqual([]);

    const items = parseNavStructure("## Using `fetch()` safely");
    expect(items.map((item) => item.text)).toEqual(["Using fetch() safely"]);

    const multiCode = parseNavStructure("## Use `a` and `b`");
    expect(multiCode.map((item) => item.text)).toEqual(["Use a and b"]);

    const snakeCase = parseNavStructure("## Use `a` and snake_case");
    expect(snakeCase.map((item) => item.text)).toEqual(["Use a and snake_case"]);

    const multiSnake = parseNavStructure("## Use `snake_case_a` and `snake_case_b`");
    expect(multiSnake.map((item) => item.text)).toEqual(["Use snake_case_a and snake_case_b"]);
  });

  it("matches rendered Markdown headings for closing hashes, HTML entities, single-char headings, and Unicode scripts", () => {
    const markdown = [
      "# Hello ###",
      "",
      "## Hello &amp; world",
      "",
      "### A",
      "",
      "#### Привет мир",
      "",
      "##### `snake_case_a` and `snake_case_b`",
    ].join("\n");

    const processor = getProcessor({
      plugins: [gfm(), customContainer(), extendedSyntaxPlugin(), Heading()],
      remarkRehype: { allowDangerousHtml: true },
      sanitize: configureMarkdownSanitizeSchema,
    });
    const html = String(processor.processSync({ value: markdown } as any));
    document.body.innerHTML = `<div class="markdown-body">${html}</div>`;

    const items = parseNavStructure(markdown);
    expect(items.map((item) => ({ level: item.level, text: item.text }))).toEqual([
      { level: 1, text: "Hello" },
      { level: 2, text: "Hello & world" },
      { level: 3, text: "A" },
      { level: 4, text: "Привет мир" },
      { level: 5, text: "snake_case_a and snake_case_b" },
    ]);

    for (const item of items) {
      const target = getEl(item, items);
      expect(target).toBeInstanceOf(HTMLElement);
      expect(target?.getAttribute("data-id")).toBe(item.text);
    }
  });
});
