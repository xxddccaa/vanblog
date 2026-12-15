import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { splitLeadingEmoji } from "../utils/splitLeadingEmoji";
import { PostBottom } from "../components/PostCard/bottom";
import { Title } from "../components/PostCard/title";

vi.mock("next/link", () => ({
  default: ({ children, href, ...rest }: { children: React.ReactNode; href: string }) =>
    React.createElement("a", { href, ...rest }, children),
}));

vi.mock("next/dynamic", () => ({
  default: () => () => null,
}));

vi.mock("../components/RenderedMarkdown", () => ({
  default: ({ html, content }: { html?: string; content: string }) =>
    React.createElement("div", null, html || content),
}));

vi.mock("../components/Comments", () => ({
  default: () => React.createElement("div", null, "comments"),
}));

vi.mock("../components/PostViewerStats", () => ({
  default: () => React.createElement("span", null, "0"),
}));

vi.mock("../components/TocMobile", () => ({
  default: () => null,
}));

describe("splitLeadingEmoji", () => {
  it("isolates single, variation-selector, and ZWJ leading emojis from titles", () => {
    expect(splitLeadingEmoji("🌌 星轨引力粒子场")).toEqual({
      emoji: "🌌",
      text: "星轨引力粒子场",
    });
    expect(splitLeadingEmoji("🛠️ 工具")).toEqual({
      emoji: "🛠️",
      text: "工具",
    });
    expect(splitLeadingEmoji("👨‍💻 Dev Notes")).toEqual({
      emoji: "👨‍💻",
      text: "Dev Notes",
    });
  });

  it("keeps plain text and bare emoji titles unchanged", () => {
    expect(splitLeadingEmoji("[Sample] Password-Protected Article Check")).toEqual({
      emoji: null,
      text: "[Sample] Password-Protected Article Check",
    });
    expect(splitLeadingEmoji("123 Numeric Title")).toEqual({
      emoji: null,
      text: "123 Numeric Title",
    });
    expect(splitLeadingEmoji("🌌")).toEqual({
      emoji: null,
      text: "🌌",
    });
  });
});

describe("PostBottom emoji alignment", () => {
  it("isolates leading emoji in a shrink-0 span and aligns both columns with items-center", () => {
    const html = renderToStaticMarkup(
      React.createElement(PostBottom, {
        id: "zh-browser-rendering-pipeline-notes",
        type: "article",
        lock: false,
        openArticleLinksInNewWindow: false,
        staticNav: {
          pre: {
            id: 1,
            title: "[Sample] Password-Protected Article Check",
            pathname: "sample-private-article",
          },
          next: {
            id: 2,
            title: "🌌 星轨引力粒子场",
            pathname: "work-gravity-particles",
          },
        },
      }),
    );

    expect(html).toContain('aria-hidden="true">🌌</span>');
    expect(html).toContain(">星轨引力粒子场</span>");
    expect(html).toContain("[Sample] Password-Protected Article Check");
    expect(html).toContain("min-h-6 items-center gap-1.5 leading-6");
    expect(html).toContain("sm:justify-end");
  });
});

describe("Article title header actions & icon share button", () => {
  it("renders title header actions inside the right-aligned action group", () => {
    const html = renderToStaticMarkup(
      React.createElement(Title, {
        type: "article",
        id: 10,
        title: "Article Heading",
        openArticleLinksInNewWindow: false,
        showEditButton: false,
        actions: React.createElement(
          "button",
          { type: "button", "aria-label": "分享" },
          "icon",
        ),
      }),
    );

    expect(html).toContain("post-card-title");
    expect(html).toContain('aria-label="分享"');
    expect(html).toContain("items-center gap-2");
  });

  it("renders an icon-only share trigger in the article title row without visible button text", async () => {
    const { default: RichPostCard } = await import("../components/RichPostCard");

    const html = renderToStaticMarkup(
      React.createElement(RichPostCard, {
        id: "sample-post",
        articleId: 42,
        title: "Sample Rich Post",
        updatedAt: new Date("2026-12-15T00:00:00.000Z"),
        createdAt: new Date("2026-12-14T00:00:00.000Z"),
        catelog: "Frontend",
        categories: ["Frontend"],
        initialContent: "Body text",
        contentFormat: "markdown",
        initialRenderedHtml: "<p>Body text</p>",
        type: "article",
        author: "VanBlog",
        tags: ["UI"],
        enableComment: "true",
        top: 0,
        private: false,
        privateSite: false,
        publicDiscoverable: true,
        openArticleLinksInNewWindow: false,
        copyrightAggreement: "BY-NC-SA",
        customCopyRight: null,
        showExpirationReminder: false,
        showEditButton: false,
        codeMaxLines: 30,
      }),
    );

    expect(html).toContain('data-testid="open-share-poster-btn"');
    expect(html).toContain('aria-label="分享"');
    expect(html).toContain("<svg");
    expect(html).not.toContain("生成分享卡片");
  });
});
