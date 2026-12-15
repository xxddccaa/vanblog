import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next/head", () => ({
  default: ({ children }: { children: React.ReactNode }) =>
    React.createElement(React.Fragment, null, children),
}));

vi.mock("../components/Layout", () => ({
  default: ({
    children,
    contentWidthMode,
  }: {
    children: React.ReactNode;
    contentWidthMode?: string;
  }) => React.createElement("div", { "data-width-mode": contentWidthMode }, children),
}));

vi.mock("../components/Layout/index", () => ({
  default: ({
    children,
    contentWidthMode,
  }: {
    children: React.ReactNode;
    contentWidthMode?: string;
  }) => React.createElement("div", { "data-width-mode": contentWidthMode }, children),
}));

vi.mock("../components/ReadingProgressBar", () => ({
  default: () => React.createElement("div", null, "progress"),
}));

vi.mock("../components/RichPostCard", () => ({
  default: ({ title }: { title: string }) => React.createElement("article", null, title),
}));

vi.mock("../components/Toc", () => ({
  default: () => React.createElement("aside", null, "toc"),
}));

vi.mock("../utils/styleContext", () => ({
  useEffectiveStyleConfig: () => ({
    layout: {
      post: "with-toc",
    },
  }),
}));

async function renderPostPage(params: {
  contentFormat: "markdown" | "html";
  articleWidthMode: "standard" | "wide" | "ultraWide" | "full";
}) {
  const { default: PostPages } = await import("../page-components/post/[id]");
  return renderToStaticMarkup(
    React.createElement(PostPages, {
      layoutProps: {
        siteName: "VanBlog",
        defaultTheme: "light",
        showSubMenu: "false",
        showEditButton: "false",
        showExpirationReminder: "false",
        copyrightAggreement: "",
        openArticleLinksInNewWindow: "false",
        enableComment: "true",
        showDonateButton: "false",
        showCopyRight: "false",
        privateSite: "false",
        baseUrl: "http://127.0.0.1:18080",
        articleWidthMode: params.articleWidthMode,
      } as any,
      article: {
        id: 42,
        title: "Sample Post",
        pathname: "sample-post",
        updatedAt: "2026-12-15T00:00:00.000Z",
        createdAt: "2026-12-15T00:00:00.000Z",
        category: "Demos",
        categories: ["Demos"],
        content: params.contentFormat === "html" ? "<div>work</div>" : "# Heading\nBody",
        contentFormat: params.contentFormat,
        private: false,
        tags: [],
        top: 0,
      } as any,
      pay: [],
      payDark: [],
      author: "Admin",
      showSubMenu: "false",
      initialRenderedHtml: "<p>Body</p>",
    }),
  );
}

describe("PostPages width promotion for HTML works", () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it("keeps markdown articles on standard when articleWidthMode is standard", async () => {
    const html = await renderPostPage({
      contentFormat: "markdown",
      articleWidthMode: "standard",
    });
    expect(html).toContain('data-width-mode="standard"');
  });

  it("promotes HTML works from default standard to ultraWide while respecting explicit overrides", async () => {
    const defaultHtmlWork = await renderPostPage({
      contentFormat: "html",
      articleWidthMode: "standard",
    });
    const wideOverride = await renderPostPage({
      contentFormat: "html",
      articleWidthMode: "wide",
    });
    const fullOverride = await renderPostPage({
      contentFormat: "html",
      articleWidthMode: "full",
    });

    expect(defaultHtmlWork).toContain('data-width-mode="ultraWide"');
    expect(wideOverride).toContain('data-width-mode="wide"');
    expect(fullOverride).toContain('data-width-mode="full"');
  });
});
