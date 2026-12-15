// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import PostFragments from "../components/PostCard/fragments";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("next/link", () => ({
  default: ({
    children,
    href,
    className,
    title,
    target,
  }: {
    children: React.ReactNode;
    href: string;
    className?: string;
    title?: string;
    target?: string;
  }) => React.createElement("a", { href, className, title, target }, children),
}));

vi.mock("react-tiny-popover", () => ({
  Popover: ({ children }: { children: React.ReactNode }) => children,
  ArrowContainer: ({ children }: { children: React.ReactNode }) => children,
}));

const jsonOk = (data: unknown) =>
  new Response(JSON.stringify({ statusCode: 200, data }), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });

const flushAsync = async (rounds = 4) => {
  for (let i = 0; i < rounds; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
};

describe("PostFragments", () => {
  let container: HTMLDivElement | null = null;
  let root: Root | null = null;

  afterEach(async () => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
    if (root) {
      await act(async () => {
        root?.unmount();
      });
      root = null;
    }
    container?.remove();
    container = null;
  });

  const mount = async (enableComment?: string | boolean) => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root!.render(
        <PostFragments
          id={141}
          openArticleLinksInNewWindow={false}
          enableComment={enableComment}
        />,
      );
    });
    await flushAsync();
  };

  it("renders only related articles and hides comment count when comments are disabled", async () => {
    const fetchMock = vi.fn(async (_input: string) =>
      jsonOk({
        commentCount: 7,
        related: [
          {
            id: 210,
            title: "Related Metric Post",
            createdAt: "2026-12-14T11:46:32.146Z",
            categories: ["ML"],
            tags: ["mAP"],
          },
        ],
        latest: [
          {
            id: 999,
            title: "Latest Unrelated Post",
            createdAt: "2026-12-14T12:00:00.000Z",
          },
        ],
        hot: [
          {
            id: 888,
            title: "Hot Unrelated Post",
            createdAt: "2026-04-14T12:00:00.000Z",
          },
        ],
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await mount("false");

    const text = container!.textContent || "";
    expect(text).toContain("相关文章");
    expect(text).toContain("Related Metric Post");
    expect(text).not.toContain("最新文章");
    expect(text).not.toContain("热门文章");
    expect(text).not.toContain("Latest Unrelated Post");
    expect(text).not.toContain("Hot Unrelated Post");
    expect(text).not.toContain("当前文章评论数");

    const links = Array.from(container!.querySelectorAll("a"));
    expect(links.length).toBe(1);
    expect(links[0]?.className).toContain("block");
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain("/api/public/article/141/fragments?limit=4");
  });

  it("hides comment count when enableComment is omitted and shows it when enabled", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonOk({
          commentCount: 7,
          related: [
            {
              id: 210,
              title: "Related Metric Post",
              createdAt: "2026-12-14T11:46:32.146Z",
            },
          ],
          latest: [],
          hot: [],
        }),
      ),
    );

    await mount(undefined);
    expect(container!.textContent).not.toContain("当前文章评论数");

    await act(async () => {
      root?.unmount();
    });
    root = null;
    container?.remove();
    container = null;

    await mount("true");
    expect(container!.textContent).toContain("当前文章评论数：7");
  });

  it("renders nothing when related articles list is empty even if latest and hot exist", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonOk({
          commentCount: 3,
          related: [],
          latest: [{ id: 10, title: "Latest Post", createdAt: "2026-12-14T00:00:00.000Z" }],
          hot: [{ id: 11, title: "Hot Post", createdAt: "2026-12-14T00:00:00.000Z" }],
        }),
      ),
    );

    await mount("true");
    expect(container!.innerHTML).toBe("");
  });
});
