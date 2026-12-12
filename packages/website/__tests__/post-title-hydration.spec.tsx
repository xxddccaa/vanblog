// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Title } from "../components/PostCard/title";
import { bindHeadingAnchors } from "../components/Markdown/heading";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("next/link", () => ({
  default: ({ children, href }: { children: React.ReactNode; href: string }) =>
    React.createElement("a", { href }, children),
}));

vi.mock("../components/PostViewerStats", () => ({
  default: () => null,
}));

describe("Title hydration safety and heading anchors", () => {
  afterEach(() => {
    window.localStorage.clear();
    document.body.innerHTML = "";
    window.history.replaceState(null, "", "/");
  });

  it("defers the admin edit link until after mount so SSR and hydration match", async () => {
    window.localStorage.setItem("token", "mock-admin-token");

    const ssrHtml = renderToStaticMarkup(
      React.createElement(Title, {
        type: "article",
        id: "sample-post",
        title: "Sample Post",
        openArticleLinksInNewWindow: false,
        showEditButton: true,
      }),
    );
    expect(ssrHtml).not.toContain("/admin/editor");

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(
        React.createElement(Title, {
          type: "article",
          id: "sample-post",
          title: "Sample Post",
          openArticleLinksInNewWindow: false,
          showEditButton: true,
        }),
      );
    });
    await act(async () => {});

    expect(container.innerHTML).toContain("/admin/editor?type=article&amp;id=sample-post");

    await act(async () => {
      root.unmount();
    });
  });

  it("updates location hash from heading data-id even when clicking nested inline code", () => {
    const wrapper = document.createElement("div");
    wrapper.innerHTML =
      '<h2 class="markdown-heading" data-id="Service Topology">Service <code>Topology</code></h2>';
    document.body.appendChild(wrapper);

    bindHeadingAnchors(wrapper);
    const codeEl = wrapper.querySelector("code")!;
    codeEl.dispatchEvent(new MouseEvent("click", { bubbles: true }));

    expect(decodeURIComponent(window.location.hash)).toBe("#Service Topology");
  });
});
