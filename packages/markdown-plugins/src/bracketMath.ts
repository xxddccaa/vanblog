import type { MarkdownBytemdPlugin } from './types.js';
import { visitTree } from './unist.js';

const DISPLAY_OPEN = '\\[';
const DISPLAY_CLOSE = '\\]';
const INLINE_OPEN = '\\(';
const INLINE_CLOSE = '\\)';

// Scan only phrasing-content containers so delimiters in separate blocks can never pair across paragraphs.
const PHRASING_PARENT_TYPES = ['paragraph', 'heading', 'tableCell'];

// Keep inline and fenced code literal.
const PROTECTED_CHILD_TYPES = ['inlineCode', 'code'];

const ESCAPED_PUNCTUATION_REGEXP = /\\([!-/:-@[-`{-~])/g;

type Point = { line: number; column: number; offset: number };
type Range = { start: number; end: number };
type Formula = Range & { display: boolean; formula: string };

function countLeadingBackslashes(source: string, index: number): number {
  let count = 0;

  for (let cursor = index - 1; cursor >= 0 && source[cursor] === '\\'; cursor -= 1) {
    count += 1;
  }

  return count;
}

function isEscaped(source: string, index: number): boolean {
  return countLeadingBackslashes(source, index) % 2 === 1;
}

// Skip escaped closing brackets such as `\\]` (LaTeX line break followed by right bracket).
function findUnescapedDelimiter(source: string, start: number, delimiter: string): number {
  let index = start;

  while (index < source.length) {
    const matchIndex = source.indexOf(delimiter, index);

    if (matchIndex === -1) {
      return -1;
    }

    if (!isEscaped(source, matchIndex)) {
      return matchIndex;
    }

    index = matchIndex + delimiter.length;
  }

  return -1;
}

// Re-unescape plain text sliced from raw source because mdast already unescapes normal text nodes.
function unescapePunctuation(raw: string): string {
  return raw.replace(ESCAPED_PUNCTUATION_REGEXP, '$1');
}

// Derive line/column positions from a known base point so source-position plugins keep working.
function offsetToPoint(source: string, base: Point, offset: number): Point {
  const consumed = source.slice(base.offset, offset);
  const lineBreaks = consumed.split('\n').length - 1;

  if (lineBreaks === 0) {
    return { line: base.line, column: base.column + consumed.length, offset };
  }

  return {
    line: base.line + lineBreaks,
    column: consumed.length - consumed.lastIndexOf('\n'),
    offset,
  };
}

// Strip container prefixes (blockquote `>` or list indentation) from continuation lines of raw display math.
function stripContainerPrefix(formula: string, prefixWidth: number): string {
  if (prefixWidth <= 0 || !formula.includes('\n')) return formula;

  return formula
    .split('\n')
    .map((line, lineIndex) => {
      if (lineIndex === 0) return line;

      let cursor = 0;
      while (cursor < prefixWidth && cursor < line.length && ' \t>'.includes(line[cursor])) {
        cursor += 1;
      }

      return line.slice(cursor);
    })
    .join('\n');
}

function trimBlockFormula(formula: string): string {
  return formula.replace(/^\n+/, '').replace(/\n+$/, '');
}

// Emit remark-math compatible AST nodes so downstream rehype-katex renders them identically.
function createMathNode(value: string, display: boolean, position: any) {
  return {
    type: display ? 'math' : 'inlineMath',
    value,
    position,
    data: {
      hName: display ? 'div' : 'span',
      hProperties: { className: ['math', display ? 'math-display' : 'math-inline'] },
      hChildren: [{ type: 'text', value }],
    },
  };
}

function overlaps(ranges: Range[], start: number, end: number): boolean {
  return ranges.some((range) => range.start < end && range.end > start);
}

function findFormulas(source: string, from: number, to: number, protectedRanges: Range[]): Formula[] {
  const formulas: Formula[] = [];
  let cursor = from;

  while (cursor < to) {
    const display = source.startsWith(DISPLAY_OPEN, cursor);
    const inline = !display && source.startsWith(INLINE_OPEN, cursor);

    if ((display || inline) && !isEscaped(source, cursor)) {
      const closeIndex = findUnescapedDelimiter(
        source,
        cursor + DISPLAY_OPEN.length,
        display ? DISPLAY_CLOSE : INLINE_CLOSE,
      );
      const end = closeIndex + DISPLAY_CLOSE.length;
      const formula =
        closeIndex === -1 ? '' : source.slice(cursor + DISPLAY_OPEN.length, closeIndex);

      if (
        closeIndex !== -1 &&
        // Stay within the current container so formulas never swallow following blocks.
        end <= to &&
        formula.trim() &&
        // Restrict inline math to a single line to avoid matching ordinary parenthetical text.
        (display || !formula.includes('\n')) &&
        !overlaps(protectedRanges, cursor, end)
      ) {
        formulas.push({ start: cursor, end, display, formula });
        cursor = end;
        continue;
      }
    }

    cursor += 1;
  }

  return formulas;
}

// Preserve original mdast children outside formula ranges while slicing spanning text nodes at formula boundaries.
function collectSegmentChildren(
  children: any[],
  from: number,
  to: number,
  source: string,
  base: Point,
): any[] {
  if (to <= from) return [];

  const kept: any[] = [];

  for (const child of children) {
    const start = child.position.start.offset;
    const end = child.position.end.offset;

    if (end <= from || start >= to) continue;
    if (start >= from && end <= to) {
      kept.push(child);
      continue;
    }

    if (child.type === 'text') {
      const sliceStart = Math.max(start, from);
      const sliceEnd = Math.min(end, to);

      if (sliceEnd > sliceStart) {
        kept.push({
          type: 'text',
          value: unescapePunctuation(source.slice(sliceStart, sliceEnd)),
          position: {
            start: offsetToPoint(source, base, sliceStart),
            end: offsetToPoint(source, base, sliceEnd),
          },
        });
      }
    }
  }

  return kept;
}

function convertPhrasingParent(parent: any, source: string): void {
  const children: any[] = parent.children || [];
  if (!children.length) return;

  // Skip the entire parent if any child lacks offsets so slicing never corrupts text.
  if (
    children.some(
      (child) =>
        child.position?.start?.offset === undefined || child.position?.end?.offset === undefined,
    )
  ) {
    return;
  }

  const base: Point = children[0].position.start;
  const from = base.offset;
  const to = children[children.length - 1].position.end.offset;

  const protectedRanges: Range[] = children
    .filter((child) => PROTECTED_CHILD_TYPES.includes(child.type))
    .map((child) => ({ start: child.position.start.offset, end: child.position.end.offset }));

  const formulas = findFormulas(source, from, to, protectedRanges);
  if (!formulas.length) return;

  const rebuilt: any[] = [];
  let cursor = from;

  for (const item of formulas) {
    rebuilt.push(...collectSegmentChildren(children, cursor, item.start, source, base));

    const start = offsetToPoint(source, base, item.start);
    const value = item.display
      ? trimBlockFormula(stripContainerPrefix(item.formula, start.column - 1))
      : item.formula;

    rebuilt.push(
      createMathNode(value, item.display, {
        start,
        end: offsetToPoint(source, base, item.end),
      }),
    );

    cursor = item.end;
  }

  rebuilt.push(...collectSegmentChildren(children, cursor, to, source, base));
  parent.children = rebuilt;
}

function isBlankText(node: any): boolean {
  return node.type === 'text' && node.value.trim() === '';
}

// Lift block math out of paragraphs to prevent invalid `<p><div class="math math-display">` nesting.
function liftDisplayMath(tree: any): void {
  visitTree(tree, 'paragraph', (node: any, index: number | undefined, parent: any) => {
    if (index === undefined || !parent) return;
    if (!node.children?.some((child: any) => child.type === 'math')) return;

    const siblings: any[] = [];
    let inlineChildren: any[] = [];

    const flushParagraph = () => {
      if (inlineChildren.some((child) => !isBlankText(child))) {
        siblings.push({ type: 'paragraph', children: inlineChildren });
      }
      inlineChildren = [];
    };

    for (const child of node.children) {
      if (child.type === 'math') {
        flushParagraph();
        siblings.push(child);
      } else {
        inlineChildren.push(child);
      }
    }

    flushParagraph();
    parent.children.splice(index, 1, ...siblings);

    return (index + siblings.length) as any;
  });
}

/**
 * Parses LaTeX `\[...\]` and `\(...\)` delimiters from raw source so backslash
 * escapes like `\\` remain intact. Must run before remark plugins that rewrite
 * text nodes (such as customContainer or extendedSyntax).
 */
export function remarkBracketMath() {
  return (tree: any, file: any) => {
    const source = String(file);

    if (!source.includes(DISPLAY_OPEN) && !source.includes(INLINE_OPEN)) {
      return;
    }

    visitTree(tree, (node: any) => {
      if (!PHRASING_PARENT_TYPES.includes(node.type)) return;
      convertPhrasingParent(node, source);
    });

    liftDisplayMath(tree);
  };
}

export function bracketMathPlugin(): MarkdownBytemdPlugin {
  return {
    remark: (processor) => processor.use(remarkBracketMath as any),
  };
}
