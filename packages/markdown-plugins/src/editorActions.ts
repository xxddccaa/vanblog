export interface EditorActionContext {
  editor?: any;
  codemirror?: any;
  appendBlock?: (content: string) => { line: number; ch?: number };
  wrapText?: (before: string, after?: string) => void;
}

export function appendEditorBlock(ctx: EditorActionContext, content: string): number {
  const { editor, appendBlock } = ctx;
  const firstLine = content.split('\n')[0] ?? '';

  let expectEofOvershoot = false;
  if (
    typeof editor?.getCursor === 'function' &&
    typeof editor?.getLine === 'function' &&
    typeof editor?.lineCount === 'function'
  ) {
    const cursor = editor.getCursor();
    const startLine = typeof cursor?.line === 'number' ? cursor.line : 0;
    let foundEmpty = false;
    for (let i = startLine; i < editor.lineCount(); i += 1) {
      if (!String(editor.getLine(i) ?? '').trim()) {
        foundEmpty = true;
        break;
      }
    }
    expectEofOvershoot = !foundEmpty;
  }

  const pos = appendBlock?.(content);
  const reportedLine = typeof pos?.line === 'number' ? pos.line : 0;

  if (typeof editor?.getLine === 'function' && typeof editor?.lineCount === 'function') {
    const maxLine = Math.max(0, editor.lineCount() - 1);
    const clamped = Math.min(Math.max(0, reportedLine), maxLine);

    // ByteMD 1.22.0 sets emptyLine = editor.lineCount() after appending "\n" at EOF without a blank
    // line and returns emptyLine + 1, which overshoots the inserted block's first line by 1.
    if (expectEofOvershoot && reportedLine > 0 && editor.getLine(reportedLine - 1) === firstLine) {
      return reportedLine - 1;
    }
    if (editor.getLine(clamped) === firstLine) {
      return clamped;
    }
    if (reportedLine > 0 && editor.getLine(reportedLine - 1) === firstLine) {
      return reportedLine - 1;
    }
  }

  return reportedLine;
}

export function wrapInlineSelection(
  ctx: EditorActionContext,
  before: string,
  after: string = before,
): void {
  const { editor, codemirror } = ctx;
  if (
    typeof editor?.somethingSelected !== 'function' ||
    typeof editor?.listSelections !== 'function' ||
    typeof editor?.getRange !== 'function' ||
    typeof editor?.replaceRange !== 'function' ||
    typeof editor?.setSelection !== 'function' ||
    typeof codemirror?.Pos !== 'function'
  ) {
    ctx.wrapText?.(before, after);
    return;
  }

  const range = editor.somethingSelected()
    ? editor.listSelections()[0]
    : editor.findWordAt(editor.getCursor());
  const from = range.from();
  const to = range.to();
  const text = editor.getRange(from, to);

  const canCheckBefore = from.ch >= before.length;
  const fromBefore = canCheckBefore ? codemirror.Pos(from.line, from.ch - before.length) : null;
  const toAfter = codemirror.Pos(to.line, to.ch + after.length);

  const isWrapped =
    fromBefore !== null &&
    editor.getRange(fromBefore, from) === before &&
    editor.getRange(to, toAfter) === after;

  if (isWrapped && fromBefore) {
    editor.replaceRange(text, fromBefore, toAfter);
    const lines = text.split('\n');
    const nextTo =
      lines.length === 1
        ? codemirror.Pos(fromBefore.line, fromBefore.ch + lines[0].length)
        : codemirror.Pos(fromBefore.line + lines.length - 1, lines[lines.length - 1].length);
    editor.setSelection(fromBefore, nextTo);
    return;
  }

  editor.replaceRange(before + text + after, from, to);
  const lines = text.split('\n');
  const nextFrom = codemirror.Pos(from.line, from.ch + before.length);
  const nextTo =
    lines.length === 1
      ? codemirror.Pos(nextFrom.line, nextFrom.ch + lines[0].length)
      : codemirror.Pos(from.line + lines.length - 1, lines[lines.length - 1].length);
  editor.setSelection(nextFrom, nextTo);
}
