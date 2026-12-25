import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("medium-zoom", () => ({
  default: vi.fn(),
}));

import ImageBox from "../components/ImageBox";

describe("ImageBox", () => {
  it("renders nothing when src is empty or whitespace", () => {
    const emptyHtml = renderToStaticMarkup(
      React.createElement(ImageBox, {
        src: "",
        alt: "author logo",
        lazyLoad: false,
      }),
    );
    const whitespaceHtml = renderToStaticMarkup(
      React.createElement(ImageBox, {
        src: "   ",
        alt: "author logo",
        lazyLoad: true,
      }),
    );

    expect(emptyHtml).toBe("");
    expect(whitespaceHtml).toBe("");
  });

  it("renders an img element when src is non-empty", () => {
    const html = renderToStaticMarkup(
      React.createElement(ImageBox, {
        src: "/logo.svg",
        alt: "author logo",
        lazyLoad: true,
      }),
    );

    expect(html).toContain("<img");
    expect(html).toContain('src="/logo.svg"');
    expect(html).toContain('alt="author logo"');
    expect(html).toContain('loading="lazy"');
    expect(html).toContain('decoding="async"');
  });
});
