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
    expect(mockedGetArticle).toHaveBeenCalledWith("wave-lab", { cache: "no-store" });
  });

  it("accepts Next-decoded single segments with embedded dots, percent signs, and unicode", async () => {
    mockedGetArticle.mockResolvedValue({ article: publicHtmlArticle });

    for (const segment of ["demo..v2", "demo-100%", "作品-2026"]) {
      const response = await callPreview(segment);
      expect(response.status).toBe(200);
      expect(mockedGetArticle).toHaveBeenCalledWith(segment, { cache: "no-store" });
    }
  });

  it("re-checks upstream on every request and fails closed after public-to-private changes", async () => {
    mockedGetArticle
      .mockResolvedValueOnce({ article: publicHtmlArticle })
      .mockResolvedValueOnce({ article: { ...publicHtmlArticle, private: true } })
      .mockResolvedValueOnce({ article: { ...publicHtmlArticle, hidden: true } });

    expect((await callPreview("wave-lab")).status).toBe(200);
    expect((await callPreview("wave-lab")).status).toBe(404);
    expect((await callPreview("wave-lab")).status).toBe(404);
    expect(mockedGetArticle).toHaveBeenCalledTimes(3);
    for (const call of mockedGetArticle.mock.calls) {
      expect(call[1]).toEqual({ cache: "no-store" });
    }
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
      ".",
      "..",
      "...",
      "../secret",
      "..\\secret",
      "wave/lab",
      "wave\\lab",
      "wave?lab",
      "wave#lab",
      "bad\nsegment",
      "bad\u0000segment",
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

describe("preview upstream fetch options", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("disables upstream cache for preview while preserving auth and article page caching", async () => {
    vi.stubEnv("VAN_BLOG_REVALIDATE", "false");
    vi.stubEnv("VANBLOG_ISR_TOKEN", "");
    vi.stubEnv("VANBLOG_SHARED_SECRET", "preview-secret");
    vi.stubEnv("WALINE_JWT_TOKEN", "");
    vi.stubEnv("VAN_BLOG_SERVER_URL", "http://server.test");

    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => ({
      json: async () => ({ data: { article: publicHtmlArticle } }),
    }));
    vi.stubGlobal("fetch", fetchMock);

    const { getArticleByIdOrPathname } = await vi.importActual<
      typeof import("../api/getArticles")
    >("../api/getArticles");

    await getArticleByIdOrPathname("demo-100%", { cache: "no-store" });
    await getArticleByIdOrPathname("edge-cache");

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(String(fetchMock.mock.calls[0][0])).toBe(
      "http://server.test/api/public/article/demo-100%25",
    );
    const previewInit = fetchMock.mock.calls[0][1] as RequestInit;
    expect(previewInit.cache).toBe("no-store");
    expect(new Headers(previewInit.headers).get("x-vanblog-internal-token")).toBe(
      "preview-secret",
    );

    const articleInit = fetchMock.mock.calls[1][1] as RequestInit;
    expect(articleInit.cache).toBe("force-cache");
    expect(new Headers(articleInit.headers).get("x-vanblog-internal-token")).toBe(
      "preview-secret",
    );
  });
});
