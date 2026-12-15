import { describe, expect, it } from "vitest";
import { generateQrMatrix } from "../utils/qrCode";
import { buildCanonicalShareUrl } from "../components/SharePosterModal";

function assertFinderPattern(modules: boolean[][], top: number, left: number) {
  for (let r = 0; r < 7; r += 1) {
    for (let c = 0; c < 7; c += 1) {
      const isBorder = r === 0 || r === 6 || c === 0 || c === 6;
      const isCenter = r >= 2 && r <= 4 && c >= 2 && c <= 4;
      expect(modules[top + r][left + c]).toBe(isBorder || isCenter);
    }
  }
}

describe("offline ISO/IEC 18004 QR code generator", () => {
  it("encodes short URLs with valid finder, timing, separator, and dark module markers", () => {
    const qr = generateQrMatrix("https://example.com/post/hello");
    expect(qr.version).toBeGreaterThanOrEqual(2);
    expect(qr.size).toBe(qr.version * 4 + 17);

    assertFinderPattern(qr.modules, 0, 0);
    assertFinderPattern(qr.modules, 0, qr.size - 7);
    assertFinderPattern(qr.modules, qr.size - 7, 0);

    // Dark module always fixed at (row = 4 * version + 9, col = 8).
    expect(qr.modules[4 * qr.version + 9][8]).toBe(true);

    // Timing patterns alternate on row 6 and col 6 between separators.
    for (let i = 8; i < qr.size - 8; i += 1) {
      if (i < 16 || i > 20) {
        expect(qr.modules[6][i]).toBe(i % 2 === 0);
        expect(qr.modules[i][6]).toBe(i % 2 === 0);
      }
    }
  });

  it("handles UTF-8 Chinese pathnames and upgrades cleanly past Version 7", () => {
    const shortUtf8 = generateQrMatrix("https://blog.example.com/post/分布式专栏");
    expect(shortUtf8.size).toBe(shortUtf8.version * 4 + 17);

    const longUrl = `https://blog.example.com/post/${"deep-architecture-note-".repeat(8)}`;
    const largeQr = generateQrMatrix(longUrl);
    expect(largeQr.version).toBeGreaterThanOrEqual(7);
    expect(largeQr.size).toBe(largeQr.version * 4 + 17);
    expect(largeQr.modules[4 * largeQr.version + 9][8]).toBe(true);
    assertFinderPattern(largeQr.modules, largeQr.size - 7, 0);
  });

  it("supports long percent-encoded Chinese slugs up to Version 20 and falls back to numeric id when exceeded", () => {
    const longChineseSlug = "这是一个专门用来测试超长中文路径编码后突破二百八十七字节限制的真实场景地址";
    const encodedChineseUrl = `https://example.com/post/${encodeURIComponent(longChineseSlug)}`;
    expect(Buffer.byteLength(encodedChineseUrl, "utf8")).toBeGreaterThan(290);
    const chineseV13PlusQr = generateQrMatrix(encodedChineseUrl);
    expect(chineseV13PlusQr.version).toBeGreaterThanOrEqual(13);
    expect(chineseV13PlusQr.version).toBeLessThanOrEqual(20);
    assertFinderPattern(chineseV13PlusQr.modules, chineseV13PlusQr.size - 7, 0);
    expect(chineseV13PlusQr.modules[4 * chineseV13PlusQr.version + 9][8]).toBe(true);

    const oversizedChineseSlug = "长".repeat(90);
    expect(
      buildCanonicalShareUrl(oversizedChineseSlug, "https://example.com", 42),
    ).toBe("https://example.com/post/42");
  });

  it("rejects inputs exceeding Version 20 Level M capacity", () => {
    expect(() => generateQrMatrix("a".repeat(700))).toThrow();
  });
});
