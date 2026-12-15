export interface QrMatrix {
  size: number;
  version: number;
  modules: boolean[][];
}

interface VersionSpec {
  version: number;
  totalCodewords: number;
  dataCodewords: number;
  ecPerBlock: number;
  g1Blocks: number;
  g1Data: number;
  g2Blocks: number;
  g2Data: number;
  remainderBits: number;
  alignmentCoords: number[];
}

// ISO/IEC 18004 Error Correction Level M parameters for Versions 1..20 (up to 666 UTF-8 bytes).
const LEVEL_M_SPECS: VersionSpec[] = [
  { version: 1, totalCodewords: 26, dataCodewords: 16, ecPerBlock: 10, g1Blocks: 1, g1Data: 16, g2Blocks: 0, g2Data: 0, remainderBits: 0, alignmentCoords: [] },
  { version: 2, totalCodewords: 44, dataCodewords: 28, ecPerBlock: 16, g1Blocks: 1, g1Data: 28, g2Blocks: 0, g2Data: 0, remainderBits: 7, alignmentCoords: [6, 18] },
  { version: 3, totalCodewords: 70, dataCodewords: 44, ecPerBlock: 26, g1Blocks: 1, g1Data: 44, g2Blocks: 0, g2Data: 0, remainderBits: 7, alignmentCoords: [6, 22] },
  { version: 4, totalCodewords: 100, dataCodewords: 64, ecPerBlock: 18, g1Blocks: 2, g1Data: 32, g2Blocks: 0, g2Data: 0, remainderBits: 7, alignmentCoords: [6, 26] },
  { version: 5, totalCodewords: 134, dataCodewords: 86, ecPerBlock: 24, g1Blocks: 2, g1Data: 43, g2Blocks: 0, g2Data: 0, remainderBits: 7, alignmentCoords: [6, 30] },
  { version: 6, totalCodewords: 172, dataCodewords: 108, ecPerBlock: 16, g1Blocks: 4, g1Data: 27, g2Blocks: 0, g2Data: 0, remainderBits: 7, alignmentCoords: [6, 34] },
  { version: 7, totalCodewords: 196, dataCodewords: 124, ecPerBlock: 18, g1Blocks: 4, g1Data: 31, g2Blocks: 0, g2Data: 0, remainderBits: 0, alignmentCoords: [6, 22, 38] },
  { version: 8, totalCodewords: 242, dataCodewords: 154, ecPerBlock: 22, g1Blocks: 2, g1Data: 38, g2Blocks: 2, g2Data: 39, remainderBits: 0, alignmentCoords: [6, 24, 42] },
  { version: 9, totalCodewords: 292, dataCodewords: 182, ecPerBlock: 22, g1Blocks: 3, g1Data: 36, g2Blocks: 2, g2Data: 37, remainderBits: 0, alignmentCoords: [6, 26, 46] },
  { version: 10, totalCodewords: 346, dataCodewords: 216, ecPerBlock: 26, g1Blocks: 4, g1Data: 43, g2Blocks: 1, g2Data: 44, remainderBits: 0, alignmentCoords: [6, 28, 50] },
  { version: 11, totalCodewords: 404, dataCodewords: 254, ecPerBlock: 30, g1Blocks: 1, g1Data: 50, g2Blocks: 4, g2Data: 51, remainderBits: 0, alignmentCoords: [6, 30, 54] },
  { version: 12, totalCodewords: 466, dataCodewords: 290, ecPerBlock: 22, g1Blocks: 6, g1Data: 36, g2Blocks: 2, g2Data: 37, remainderBits: 0, alignmentCoords: [6, 32, 58] },
  { version: 13, totalCodewords: 532, dataCodewords: 334, ecPerBlock: 22, g1Blocks: 8, g1Data: 37, g2Blocks: 1, g2Data: 38, remainderBits: 0, alignmentCoords: [6, 34, 62] },
  { version: 14, totalCodewords: 581, dataCodewords: 365, ecPerBlock: 24, g1Blocks: 4, g1Data: 40, g2Blocks: 5, g2Data: 41, remainderBits: 3, alignmentCoords: [6, 26, 46, 66] },
  { version: 15, totalCodewords: 655, dataCodewords: 415, ecPerBlock: 24, g1Blocks: 5, g1Data: 41, g2Blocks: 5, g2Data: 42, remainderBits: 3, alignmentCoords: [6, 26, 48, 70] },
  { version: 16, totalCodewords: 733, dataCodewords: 453, ecPerBlock: 28, g1Blocks: 7, g1Data: 45, g2Blocks: 3, g2Data: 46, remainderBits: 3, alignmentCoords: [6, 26, 50, 74] },
  { version: 17, totalCodewords: 815, dataCodewords: 507, ecPerBlock: 28, g1Blocks: 10, g1Data: 46, g2Blocks: 1, g2Data: 47, remainderBits: 3, alignmentCoords: [6, 30, 54, 78] },
  { version: 18, totalCodewords: 901, dataCodewords: 563, ecPerBlock: 26, g1Blocks: 9, g1Data: 43, g2Blocks: 4, g2Data: 44, remainderBits: 3, alignmentCoords: [6, 30, 56, 82] },
  { version: 19, totalCodewords: 991, dataCodewords: 627, ecPerBlock: 26, g1Blocks: 3, g1Data: 44, g2Blocks: 11, g2Data: 45, remainderBits: 3, alignmentCoords: [6, 30, 58, 86] },
  { version: 20, totalCodewords: 1085, dataCodewords: 669, ecPerBlock: 26, g1Blocks: 3, g1Data: 41, g2Blocks: 13, g2Data: 42, remainderBits: 3, alignmentCoords: [6, 34, 62, 90] },
];

export const MAX_QR_UTF8_BYTES = 666;

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);

(() => {
  let value = 1;
  for (let i = 0; i < 255; i += 1) {
    GF_EXP[i] = value;
    GF_EXP[i + 255] = value;
    GF_LOG[value] = i;
    value <<= 1;
    if (value & 0x100) {
      value ^= 0x11d;
    }
  }
})();

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) {
    return 0;
  }
  return GF_EXP[(GF_LOG[a] + GF_LOG[b]) % 255];
}

function buildRsGenerator(ecCount: number): Uint8Array {
  let poly = new Uint8Array([1]);
  for (let i = 0; i < ecCount; i += 1) {
    const next = new Uint8Array(poly.length + 1);
    const factor = GF_EXP[i];
    for (let j = 0; j < poly.length; j += 1) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], factor);
    }
    poly = next;
  }
  return poly;
}

function computeRsRemainder(data: Uint8Array, ecCount: number): Uint8Array {
  const gen = buildRsGenerator(ecCount);
  const work = new Uint8Array(data.length + ecCount);
  work.set(data, 0);
  for (let i = 0; i < data.length; i += 1) {
    const coef = work[i];
    if (coef !== 0) {
      for (let j = 0; j < gen.length; j += 1) {
        work[i + j] ^= gfMul(gen[j], coef);
      }
    }
  }
  return work.slice(data.length);
}

function encodeUtf8Bytes(input: string): Uint8Array {
  if (typeof TextEncoder !== "undefined") {
    return new TextEncoder().encode(input);
  }
  const bytes: number[] = [];
  for (let i = 0; i < input.length; i += 1) {
    const code = input.charCodeAt(i);
    if (code < 0x80) {
      bytes.push(code);
    } else if (code < 0x800) {
      bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    } else if (code < 0xd800 || code >= 0xe000) {
      bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    } else {
      i += 1;
      const surrogate = 0x10000 + (((code & 0x3ff) << 10) | (input.charCodeAt(i) & 0x3ff));
      bytes.push(
        0xf0 | (surrogate >> 18),
        0x80 | ((surrogate >> 12) & 0x3f),
        0x80 | ((surrogate >> 6) & 0x3f),
        0x80 | (surrogate & 0x3f),
      );
    }
  }
  return new Uint8Array(bytes);
}

function pushBits(bits: number[], value: number, length: number): void {
  for (let i = length - 1; i >= 0; i -= 1) {
    bits.push((value >>> i) & 1);
  }
}

function selectVersion(byteLength: number): VersionSpec {
  for (let i = 0; i < LEVEL_M_SPECS.length; i += 1) {
    const spec = LEVEL_M_SPECS[i];
    const countBits = spec.version <= 9 ? 8 : 16;
    const requiredBytes = Math.ceil((4 + countBits) / 8) + byteLength;
    if (requiredBytes <= spec.dataCodewords && 4 + countBits + byteLength * 8 <= spec.dataCodewords * 8) {
      return spec;
    }
  }
  throw new Error("URL too long for offline QR matrix encoder");
}

function encodeCodewords(payload: Uint8Array, spec: VersionSpec): number[] {
  const bits: number[] = [];
  const countBits = spec.version <= 9 ? 8 : 16;
  // Byte mode indicator (0100).
  pushBits(bits, 0x4, 4);
  pushBits(bits, payload.length, countBits);
  for (let i = 0; i < payload.length; i += 1) {
    pushBits(bits, payload[i], 8);
  }

  const maxDataBits = spec.dataCodewords * 8;
  const terminatorLen = Math.min(4, maxDataBits - bits.length);
  for (let i = 0; i < terminatorLen; i += 1) {
    bits.push(0);
  }
  while (bits.length % 8 !== 0) {
    bits.push(0);
  }

  const dataBytes = new Uint8Array(spec.dataCodewords);
  const encodedByteCount = bits.length / 8;
  for (let i = 0; i < encodedByteCount; i += 1) {
    let b = 0;
    for (let j = 0; j < 8; j += 1) {
      b = (b << 1) | bits[i * 8 + j];
    }
    dataBytes[i] = b;
  }
  for (let i = encodedByteCount; i < spec.dataCodewords; i += 1) {
    dataBytes[i] = (i - encodedByteCount) % 2 === 0 ? 0xec : 0x11;
  }

  const dataBlocks: Uint8Array[] = [];
  const ecBlocks: Uint8Array[] = [];
  let offset = 0;
  for (let b = 0; b < spec.g1Blocks; b += 1) {
    const slice = dataBytes.slice(offset, offset + spec.g1Data);
    offset += spec.g1Data;
    dataBlocks.push(slice);
    ecBlocks.push(computeRsRemainder(slice, spec.ecPerBlock));
  }
  for (let b = 0; b < spec.g2Blocks; b += 1) {
    const slice = dataBytes.slice(offset, offset + spec.g2Data);
    offset += spec.g2Data;
    dataBlocks.push(slice);
    ecBlocks.push(computeRsRemainder(slice, spec.ecPerBlock));
  }

  const allBits: number[] = [];
  const maxBlockDataLen = Math.max(spec.g1Data, spec.g2Data);
  for (let i = 0; i < maxBlockDataLen; i += 1) {
    for (let b = 0; b < dataBlocks.length; b += 1) {
      if (i < dataBlocks[b].length) {
        pushBits(allBits, dataBlocks[b][i], 8);
      }
    }
  }
  for (let i = 0; i < spec.ecPerBlock; i += 1) {
    for (let b = 0; b < ecBlocks.length; b += 1) {
      pushBits(allBits, ecBlocks[b][i], 8);
    }
  }
  for (let i = 0; i < spec.remainderBits; i += 1) {
    allBits.push(0);
  }
  return allBits;
}

function createGrid<T>(size: number, fill: T): T[][] {
  const grid: T[][] = [];
  for (let r = 0; r < size; r += 1) {
    grid.push(new Array<T>(size).fill(fill));
  }
  return grid;
}

function placeFinder(
  modules: boolean[][],
  reserved: boolean[][],
  top: number,
  left: number,
): void {
  const size = modules.length;
  for (let dr = -1; dr <= 7; dr += 1) {
    for (let dc = -1; dc <= 7; dc += 1) {
      const r = top + dr;
      const c = left + dc;
      if (r < 0 || r >= size || c < 0 || c >= size) {
        continue;
      }
      reserved[r][c] = true;
      const isSeparator = dr === -1 || dr === 7 || dc === -1 || dc === 7;
      if (isSeparator) {
        modules[r][c] = false;
      } else {
        const isBorder = dr === 0 || dr === 6 || dc === 0 || dc === 6;
        const isCenter = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
        modules[r][c] = isBorder || isCenter;
      }
    }
  }
}

function placeAlignment(
  modules: boolean[][],
  reserved: boolean[][],
  centerRow: number,
  centerCol: number,
): void {
  for (let dr = -2; dr <= 2; dr += 1) {
    for (let dc = -2; dc <= 2; dc += 1) {
      if (reserved[centerRow + dr][centerCol + dc]) {
        return;
      }
    }
  }
  for (let dr = -2; dr <= 2; dr += 1) {
    for (let dc = -2; dc <= 2; dc += 1) {
      const r = centerRow + dr;
      const c = centerCol + dc;
      reserved[r][c] = true;
      modules[r][c] = Math.abs(dr) === 2 || Math.abs(dc) === 2 || (dr === 0 && dc === 0);
    }
  }
}

function computeFormatBits(maskPattern: number): number {
  // Error correction level M has format indicator 00 (0).
  const data = maskPattern & 0x7;
  let rem = data << 10;
  const poly = 0x537;
  for (let i = 14; i >= 10; i -= 1) {
    if ((rem >>> i) & 1) {
      rem ^= poly << (i - 10);
    }
  }
  return ((data << 10) | rem) ^ 0x5412;
}

function computeVersionBits(version: number): number {
  let rem = version << 12;
  const poly = 0x1f25;
  for (let i = 17; i >= 12; i -= 1) {
    if ((rem >>> i) & 1) {
      rem ^= poly << (i - 12);
    }
  }
  return (version << 12) | rem;
}

function applyFormatInfo(modules: boolean[][], maskPattern: number): void {
  const size = modules.length;
  const bits = computeFormatBits(maskPattern);
  const bit = (idx: number) => Boolean((bits >>> idx) & 1);

  for (let i = 0; i <= 5; i += 1) {
    modules[8][i] = bit(14 - i);
  }
  modules[8][7] = bit(8);
  modules[8][8] = bit(7);
  modules[7][8] = bit(6);
  for (let i = 0; i <= 5; i += 1) {
    modules[5 - i][8] = bit(5 - i);
  }

  for (let i = 0; i < 7; i += 1) {
    modules[size - 1 - i][8] = bit(14 - i);
  }
  for (let i = 0; i < 8; i += 1) {
    modules[8][size - 8 + i] = bit(7 - i);
  }
}

function applyVersionInfo(modules: boolean[][], version: number): void {
  if (version < 7) {
    return;
  }
  const size = modules.length;
  const bits = computeVersionBits(version);
  for (let i = 0; i < 18; i += 1) {
    const val = Boolean((bits >>> i) & 1);
    const a = Math.floor(i / 3);
    const b = size - 11 + (i % 3);
    modules[b][a] = val;
    modules[a][b] = val;
  }
}

function reserveFormatAndVersion(reserved: boolean[][], version: number): void {
  const size = reserved.length;
  for (let i = 0; i <= 8; i += 1) {
    if (i !== 6) {
      reserved[8][i] = true;
      reserved[i][8] = true;
    }
  }
  for (let i = 0; i < 7; i += 1) {
    reserved[size - 1 - i][8] = true;
  }
  for (let i = 0; i < 8; i += 1) {
    reserved[8][size - 8 + i] = true;
  }
  // Fixed dark module.
  reserved[4 * version + 9][8] = true;

  if (version >= 7) {
    for (let i = 0; i < 6; i += 1) {
      for (let j = 0; j < 3; j += 1) {
        reserved[size - 11 + j][i] = true;
        reserved[i][size - 11 + j] = true;
      }
    }
  }
}

function maskMatches(maskId: number, row: number, col: number): boolean {
  switch (maskId) {
    case 0:
      return (row + col) % 2 === 0;
    case 1:
      return row % 2 === 0;
    case 2:
      return col % 3 === 0;
    case 3:
      return (row + col) % 3 === 0;
    case 4:
      return (Math.floor(row / 2) + Math.floor(col / 3)) % 2 === 0;
    case 5:
      return ((row * col) % 2) + ((row * col) % 3) === 0;
    case 6:
      return (((row * col) % 2) + ((row * col) % 3)) % 2 === 0;
    default:
      return (((row + col) % 2) + ((row * col) % 3)) % 2 === 0;
  }
}

function computePenalty(modules: boolean[][]): number {
  const size = modules.length;
  let score = 0;

  // Rule 1: adjacent modules in same color along rows and columns.
  for (let r = 0; r < size; r += 1) {
    let rowRun = 1;
    let colRun = 1;
    for (let c = 1; c < size; c += 1) {
      if (modules[r][c] === modules[r][c - 1]) {
        rowRun += 1;
      } else {
        if (rowRun >= 5) score += 3 + (rowRun - 5);
        rowRun = 1;
      }
      if (modules[c][r] === modules[c - 1][r]) {
        colRun += 1;
      } else {
        if (colRun >= 5) score += 3 + (colRun - 5);
        colRun = 1;
      }
    }
    if (rowRun >= 5) score += 3 + (rowRun - 5);
    if (colRun >= 5) score += 3 + (colRun - 5);
  }

  // Rule 2: 2x2 same-color blocks.
  for (let r = 0; r < size - 1; r += 1) {
    for (let c = 0; c < size - 1; c += 1) {
      const color = modules[r][c];
      if (
        modules[r][c + 1] === color &&
        modules[r + 1][c] === color &&
        modules[r + 1][c + 1] === color
      ) {
        score += 3;
      }
    }
  }

  // Rule 3: 1:1:3:1:1 finder-like ratios flanked by 4 light modules.
  const isFinderRun = (arr: boolean[], idx: number) =>
    arr[idx] &&
    !arr[idx + 1] &&
    arr[idx + 2] &&
    arr[idx + 3] &&
    arr[idx + 4] &&
    !arr[idx + 5] &&
    arr[idx + 6];
  for (let r = 0; r < size; r += 1) {
    const row = modules[r];
    const col: boolean[] = [];
    for (let k = 0; k < size; k += 1) {
      col.push(modules[k][r]);
    }
    for (let i = 0; i <= size - 11; i += 1) {
      const rowLeftLight = !row[i] && !row[i + 1] && !row[i + 2] && !row[i + 3];
      const rowRightLight = !row[i + 7] && !row[i + 8] && !row[i + 9] && !row[i + 10];
      if ((rowLeftLight && isFinderRun(row, i + 4)) || (isFinderRun(row, i) && rowRightLight)) {
        score += 40;
      }
      const colLeftLight = !col[i] && !col[i + 1] && !col[i + 2] && !col[i + 3];
      const colRightLight = !col[i + 7] && !col[i + 8] && !col[i + 9] && !col[i + 10];
      if ((colLeftLight && isFinderRun(col, i + 4)) || (isFinderRun(col, i) && colRightLight)) {
        score += 40;
      }
    }
  }

  // Rule 4: balance of dark modules.
  let darkCount = 0;
  for (let r = 0; r < size; r += 1) {
    for (let c = 0; c < size; c += 1) {
      if (modules[r][c]) {
        darkCount += 1;
      }
    }
  }
  const percent = (darkCount * 100) / (size * size);
  const prev5 = Math.floor(percent / 5) * 5;
  const next5 = Math.ceil(percent / 5) * 5;
  score += Math.min(Math.abs(prev5 - 50), Math.abs(next5 - 50)) * 2;
  return score;
}

function buildMatrixWithMask(
  spec: VersionSpec,
  codewordBits: number[],
  maskPattern: number,
): boolean[][] {
  const size = spec.version * 4 + 17;
  const modules = createGrid(size, false);
  const reserved = createGrid(size, false);

  placeFinder(modules, reserved, 0, 0);
  placeFinder(modules, reserved, 0, size - 7);
  placeFinder(modules, reserved, size - 7, 0);

  for (let i = 0; i < spec.alignmentCoords.length; i += 1) {
    for (let j = 0; j < spec.alignmentCoords.length; j += 1) {
      placeAlignment(
        modules,
        reserved,
        spec.alignmentCoords[i],
        spec.alignmentCoords[j],
      );
    }
  }

  // Timing patterns.
  for (let i = 8; i < size - 8; i += 1) {
    if (!reserved[6][i]) {
      reserved[6][i] = true;
      modules[6][i] = i % 2 === 0;
    }
    if (!reserved[i][6]) {
      reserved[i][6] = true;
      modules[i][6] = i % 2 === 0;
    }
  }

  reserveFormatAndVersion(reserved, spec.version);
  modules[4 * spec.version + 9][8] = true;

  // Zig-zag data module placement.
  let bitIdx = 0;
  let upward = true;
  for (let rightCol = size - 1; rightCol > 0; rightCol -= 2) {
    if (rightCol === 6) {
      rightCol -= 1;
    }
    for (let step = 0; step < size; step += 1) {
      const row = upward ? size - 1 - step : step;
      for (let dc = 0; dc < 2; dc += 1) {
        const col = rightCol - dc;
        if (reserved[row][col]) {
          continue;
        }
        const bit = bitIdx < codewordBits.length ? codewordBits[bitIdx] === 1 : false;
        bitIdx += 1;
        modules[row][col] = maskMatches(maskPattern, row, col) ? !bit : bit;
      }
    }
    upward = !upward;
  }

  applyFormatInfo(modules, maskPattern);
  applyVersionInfo(modules, spec.version);
  return modules;
}

export function canEncodeQrText(text: string): boolean {
  const bytes = encodeUtf8Bytes(String(text || ""));
  return bytes.length <= MAX_QR_UTF8_BYTES;
}

/**
 * Generates an ISO/IEC 18004 Model 2 QR matrix (Byte mode, ECC Level M, Versions 1..20)
 * completely offline with zero third-party or network dependencies.
 */
export function generateQrMatrix(text: string): QrMatrix {
  const bytes = encodeUtf8Bytes(String(text || ""));
  const spec = selectVersion(bytes.length);
  const codewordBits = encodeCodewords(bytes, spec);
  const size = spec.version * 4 + 17;

  let bestModules: boolean[][] | null = null;
  let bestScore = Number.POSITIVE_INFINITY;
  for (let mask = 0; mask < 8; mask += 1) {
    const candidate = buildMatrixWithMask(spec, codewordBits, mask);
    const penalty = computePenalty(candidate);
    if (penalty < bestScore) {
      bestScore = penalty;
      bestModules = candidate;
    }
  }

  return {
    size,
    version: spec.version,
    modules: bestModules!,
  };
}
