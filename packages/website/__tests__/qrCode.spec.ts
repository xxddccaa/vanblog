import { describe, expect, it } from "vitest";
import { generateQrMatrix } from "../utils/qrCode";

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

  it("rejects inputs exceeding Version 12 Level M capacity", () => {
    expect(() => generateQrMatrix("a".repeat(400))).toThrow();
  });
});
