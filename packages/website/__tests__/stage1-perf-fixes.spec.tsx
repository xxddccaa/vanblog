// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { renderMarkdownToHtml, renderMarkdownWithToc } from "../utils/renderMarkdown";
import { parseNavStructure } from "../components/MarkdownTocBar/tools";
import { buildPostMetadata } from "../utils/seoMetadata";

describe("Stage 1 website perf and SEO fixes", () => {
  it("produces identical HTML and TOC from a single renderMarkdownWithToc pass", () => {
    const md = [
      "# Overview",
      "",
      "Check [external](https://example.com) and [jump](#Overview).",
      "",
      "## Details",
      "",
      "## Details-2",
      "",
      "## Details",
      "",
      "Body text with math $x^2 + 1$.",
    ].join("\n");

    const singlePass = renderMarkdownWithToc(md, 15);
    const legacyHtml = renderMarkdownToHtml(md, 15);
    const legacyToc = parseNavStructure(md);

    expect(singlePass.html).toBe(legacyHtml);
    expect(singlePass.tocItems).toEqual(legacyToc);
    // Repeated headings get unique HTML ids even when an explicit Details-2 heading already exists.
    expect(singlePass.html).toContain('id="Details"');
    expect(singlePass.html).toContain('id="Details-2"');
    expect(singlePass.html).toContain('id="Details-3"');
    expect(singlePass.html).not.toMatch(/href="#Overview"[^>]*target="_blank"/);
    expect(singlePass.html).toMatch(/href="https:\/\/example\.com"[^>]*target="_blank"/);
  });

  it("emits keywords in App Router metadata for discoverable articles", () => {
    const metadata = buildPostMetadata(
      {
        version: "2.2.0",
        tags: [],
        totalArticles: 1,
        totalWordCount: 100,
        menus: [],
        meta: {
          categories: ["Tech"],
          links: [],
          socials: [],
          rewards: [],
          about: { updatedAt: "2026-01-01T00:00:00Z", content: "" },
          siteInfo: {
            author: "Owner",
            authorDesc: "",
            authorLogo: "",
            siteLogo: "",
            favicon: "/logo.svg",
            siteName: "MyBlog",
            siteDesc: "Notes",
            beianNumber: "",
            beianUrl: "",
            payAliPay: "",
            payWechat: "",
            since: "2025-01-01",
            baseUrl: "https://example.com",
            copyrightAggreement: "BY-NC-SA",
          },
        },
      } as any,
      {
        id: 1,
        title: "Hello World",
        content: "Body text",
        category: "Tech",
        tags: ["TypeScript", "NextJS"],
        createdAt: "2026-01-01T00:00:00Z",
        updatedAt: "2026-01-02T00:00:00Z",
        private: false,
      } as any,
    );

    expect(metadata.keywords).toEqual(expect.arrayContaining(["TypeScript", "NextJS"]));
  });
});
