import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const mockedGetArticle = vi.fn();

let GET: typeof import("../app/works/preview/[segment]/route").GET;

beforeAll(async () => {
  vi.doMock("../api/getArticles", () => ({
    getArticleByIdOrPathname: mockedGetArticle,
  }));
  ({ GET } = await import("../app/works/preview/[segment]/route"));
});

afterAll(() => {
  vi.doUnmock("../api/getArticles");
  vi.resetModules();
});

const publicHtmlArticle = {
  id: 7,
  title: "Wave Lab",
  pathname: "wave-lab",
  contentFormat: "html" as const,
  private: false,
  hidden: false,
  content: "<main>Wave Lab Canvas</main>",
  category: "Demos",
  categories: ["Demos"],
  tags: ["canvas"],
  createdAt: "2026-12-10T00:00:00.000Z",
  updatedAt: "2026-12-10T00:00:00.000Z",
};

const callPreview = async (segment: unknown) =>
  GET(new Request("http://localhost/works/preview/wave-lab"), {
    params: Promise.resolve({ segment } as any),
  });

describe("/works/preview/[segment] route handler", () => {
  beforeEach(() => {
    mockedGetArticle.mockReset();
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it("returns public HTML works with the whitelisted payload and security headers", async () => {
    mockedGetArticle.mockResolvedValue({ article: publicHtmlArticle });

    const response = await callPreview("wave-lab");

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      id: 7,
      title: "Wave Lab",
      path: "wave-lab",
      content: "<main>Wave Lab Canvas</main>",
    });
    expect(response.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(mockedGetArticle).toHaveBeenCalledWith("wave-lab");
  });

  it("fails closed with 404 for markdown, private, hidden, missing, and failed articles", async () => {
    const cases = [
      { article: { ...publicHtmlArticle, contentFormat: "markdown" as const } },
      { article: { ...publicHtmlArticle, private: true } },
      { article: { ...publicHtmlArticle, hidden: true } },
      { article: { ...publicHtmlArticle, content: null } },
      { article: undefined },
      {},
    ];

    for (const value of cases) {
      mockedGetArticle.mockReset();
      mockedGetArticle.mockResolvedValue(value as any);
      const response = await callPreview("wave-lab");
      expect(response.status).toBe(404);
      expect(response.headers.get("x-robots-tag")).toBe("noindex, nofollow");
      expect(await response.json()).toEqual({ error: "Not found" });
    }

    mockedGetArticle.mockReset();
    mockedGetArticle.mockRejectedValue(new Error("upstream failed"));
    const failed = await callPreview("wave-lab");
    expect(failed.status).toBe(404);
  });

  it("returns 400 for empty or illegal segment values without hitting the article API", async () => {
    const invalidSegments: unknown[] = [
      "",
      "   ",
      "../secret",
      "wave/lab",
      "wave\\lab",
      "wave?lab",
      "wave#lab",
      "%2e%2e%2fsecret",
      "bad%zz",
      ".",
      "..",
      "bad\nsegment",
      "a".repeat(241),
      123,
      undefined,
    ];

    for (const segment of invalidSegments) {
      const response = await callPreview(segment);
      expect(response.status).toBe(400);
      expect(response.headers.get("cache-control")).toBe("private, no-store");
      expect(await response.json()).toEqual({ error: "Invalid preview segment" });
    }
    expect(mockedGetArticle).not.toHaveBeenCalled();
  });
});
