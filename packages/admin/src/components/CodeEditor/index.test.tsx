import { cleanup, render, screen } from '@testing-library/react';
import { EditorView } from '@codemirror/view';
import React from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CodeEditorHandle, CodeEditorProps } from './index';

const mockThemeState = {
  navTheme: 'light' as string | undefined,
};

vi.mock('@umijs/max', () => ({
  __esModule: true,
  useModel: () => ({
    initialState: {
      settings: {
        navTheme: mockThemeState.navTheme,
      },
    },
  }),
}));

let CodeEditor: React.ForwardRefExoticComponent<
  CodeEditorProps & React.RefAttributes<CodeEditorHandle>
>;
let getLanguageExtension: typeof import('./index').getLanguageExtension;
let normalizeCodeLanguage: typeof import('./index').normalizeCodeLanguage;

beforeAll(async () => {
  const mod = await import('./index');
  CodeEditor = mod.default;
  getLanguageExtension = mod.getLanguageExtension;
  normalizeCodeLanguage = mod.normalizeCodeLanguage;
});

describe('CodeEditor (CodeMirror 6)', () => {
  beforeEach(() => {
    mockThemeState.navTheme = 'light';
  });

  afterEach(() => {
    cleanup();
  });

  it('normalizes and resolves CSS, JS, TS, JSON, and HTML language extensions', () => {
    expect(normalizeCodeLanguage('css')).toBe('css');
    expect(normalizeCodeLanguage('scss')).toBe('css');
    expect(normalizeCodeLanguage('js')).toBe('javascript');
    expect(normalizeCodeLanguage('javascript')).toBe('javascript');
    expect(normalizeCodeLanguage('ts')).toBe('typescript');
    expect(normalizeCodeLanguage('typescript')).toBe('typescript');
    expect(normalizeCodeLanguage('json')).toBe('json');
    expect(normalizeCodeLanguage('html')).toBe('html');
    expect(normalizeCodeLanguage('unknown')).toBe('unknown');

    expect(getLanguageExtension('css')).not.toEqual([]);
    expect(getLanguageExtension('javascript')).not.toEqual([]);
    expect(getLanguageExtension('typescript')).not.toEqual([]);
    expect(getLanguageExtension('json')).not.toEqual([]);
    expect(getLanguageExtension('html')).not.toEqual([]);
    expect(getLanguageExtension('unknown')).toEqual([]);
  });

  it('renders controlled value with width, height, and style props', () => {
    const onChange = vi.fn();
    const { container } = render(
      <CodeEditor
        value={'body { color: red; }'}
        onChange={onChange}
        language="css"
        width={640}
        height="calc(100vh - 82px)"
        style={{ border: '1px solid #ccc' }}
      />,
    );

    const host = screen.getByTestId('code-editor');
    expect(host.dataset.language).toBe('css');
    expect(host.dataset.theme).toBe('light');
    expect(host.style.width).toBe('640px');
    expect(host.style.height).toBe('calc(100vh - 82px)');
    expect((host.parentElement as HTMLElement).style.border).toBe('1px solid rgb(204, 204, 204)');

    const cmEditor = container.querySelector('.cm-editor');
    expect(cmEditor).not.toBeNull();
    const view = EditorView.findFromDOM(cmEditor as HTMLElement);
    expect(view?.state.doc.toString()).toBe('body { color: red; }');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('defaults width to 100% and accepts numeric height as used in Customizing', () => {
    render(
      <CodeEditor value={'<div>hello</div>'} onChange={vi.fn()} language="html" height={600} />,
    );

    const host = screen.getByTestId('code-editor');
    expect(host.style.width).toBe('100%');
    expect(host.style.height).toBe('600px');
    expect(host.dataset.language).toBe('html');
  });

  it('syncs external value updates without triggering onChange and calls latest onChange on edits', () => {
    const firstOnChange = vi.fn();
    const secondOnChange = vi.fn();

    const { container, rerender } = render(
      <CodeEditor
        value="const a = 1;"
        onChange={firstOnChange}
        language="javascript"
        height={400}
      />,
    );

    const cmEditor = container.querySelector('.cm-editor') as HTMLElement;
    const view = EditorView.findFromDOM(cmEditor);
    expect(view).not.toBeNull();

    // External prop update (e.g. switching tabs or files) must not emit onChange.
    rerender(
      <CodeEditor value='{"ok": true}' onChange={secondOnChange} language="json" height={400} />,
    );
    expect(view?.state.doc.toString()).toBe('{"ok": true}');
    expect(firstOnChange).not.toHaveBeenCalled();
    expect(secondOnChange).not.toHaveBeenCalled();
    expect(screen.getByTestId('code-editor').dataset.language).toBe('json');

    // User edit must invoke the latest onChange callback, not the stale initial closure.
    view?.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: '{"ok": false}' },
    });
    expect(firstOnChange).not.toHaveBeenCalled();
    expect(secondOnChange).toHaveBeenCalledTimes(1);
    expect(secondOnChange).toHaveBeenCalledWith('{"ok": false}');
  });

  it('switches between light and dark themes in place without destroying the editor instance', () => {
    mockThemeState.navTheme = 'realDark';
    const { container, rerender } = render(
      <CodeEditor
        value="const x: number = 1;"
        onChange={vi.fn()}
        language="typescript"
        height={300}
      />,
    );

    const host = screen.getByTestId('code-editor');
    const cmEditor = container.querySelector('.cm-editor') as HTMLElement;
    const initialView = EditorView.findFromDOM(cmEditor);
    expect(host.dataset.theme).toBe('dark');
    expect(cmEditor.className).toContain('cm-editor');

    mockThemeState.navTheme = 'light';
    rerender(
      <CodeEditor
        value="const x: number = 1;"
        onChange={vi.fn()}
        language="typescript"
        height={300}
      />,
    );

    const updatedCmEditor = container.querySelector('.cm-editor') as HTMLElement;
    expect(host.dataset.theme).toBe('light');
    expect(EditorView.findFromDOM(updatedCmEditor)).toBe(initialView);
    expect(initialView?.state.doc.toString()).toBe('const x: number = 1;');
  });

  it('destroys the CodeMirror view cleanly on unmount', () => {
    const { container, unmount } = render(
      <CodeEditor value="p { margin: 0; }" onChange={vi.fn()} language="css" height={300} />,
    );

    expect(container.querySelector('.cm-editor')).not.toBeNull();
    unmount();
    expect(container.querySelector('.cm-editor')).toBeNull();
  });

  it('defaults undefined navTheme to light mode matching resolveAdminThemeMode', () => {
    mockThemeState.navTheme = undefined;
    render(<CodeEditor value="const a = 1;" onChange={vi.fn()} language="typescript" height={200} />);

    expect(screen.getByTestId('code-editor').dataset.theme).toBe('light');
  });

  it('applies minimal diff and preserves clamped selection on external value sync', () => {
    const { container, rerender } = render(
      <CodeEditor value="abcdef" onChange={vi.fn()} language="javascript" height={200} />,
    );

    const cmEditor = container.querySelector('.cm-editor') as HTMLElement;
    const view = EditorView.findFromDOM(cmEditor)!;
    view.dispatch({ selection: { anchor: 3, head: 3 } });

    rerender(<CodeEditor value="abcXYZdef" onChange={vi.fn()} language="javascript" height={200} />);
    expect(view.state.doc.toString()).toBe('abcXYZdef');
    expect(view.state.selection.main.anchor).toBe(3);
    expect(view.state.selection.main.head).toBe(3);

    view.dispatch({ selection: { anchor: 8, head: 9 } });
    rerender(<CodeEditor value="ab" onChange={vi.fn()} language="javascript" height={200} />);
    expect(view.state.doc.toString()).toBe('ab');
    expect(view.state.selection.main.anchor).toBe(2);
    expect(view.state.selection.main.head).toBe(2);
  });

  it('keeps UTF-16 surrogate pairs intact during external diff sync and selection clamping', () => {
    const { container, rerender } = render(
      <CodeEditor value="a😀" onChange={vi.fn()} language="javascript" height={200} />,
    );

    const cmEditor = container.querySelector('.cm-editor') as HTMLElement;
    const view = EditorView.findFromDOM(cmEditor)!;

    // Replacing emoji sharing a high surrogate must replace the full surrogate pair.
    rerender(<CodeEditor value="a😁" onChange={vi.fn()} language="javascript" height={200} />);
    expect(view.state.doc.toString()).toBe('a😁');

    // Shrinking text when selection lands inside a boundary emoji must snap back off the low surrogate.
    rerender(<CodeEditor value="ab😀cd" onChange={vi.fn()} language="javascript" height={200} />);
    view.dispatch({ selection: { anchor: 3, head: 5 } });
    rerender(<CodeEditor value="ab😀" onChange={vi.fn()} language="javascript" height={200} />);
    expect(view.state.doc.toString()).toBe('ab😀');
    expect(view.state.selection.main.anchor).toBe(2);
    expect(view.state.selection.main.head).toBe(4);
  });

  it('exposes jumpToLine ref handle and renders placeholder text when empty', () => {
    const ref = React.createRef<CodeEditorHandle>();
    const { container, rerender } = render(
      <CodeEditor
        ref={ref}
        value=""
        onChange={vi.fn()}
        language="html"
        height={240}
        placeholder="Write HTML here"
      />,
    );

    expect(container.querySelector('.cm-placeholder')?.textContent).toContain('Write HTML here');

    rerender(
      <CodeEditor
        ref={ref}
        value={'line 1\nline 2\n<div>err</div>\nline 4'}
        onChange={vi.fn()}
        language="html"
        height={240}
      />,
    );

    const cmEditor = container.querySelector('.cm-editor') as HTMLElement;
    const view = EditorView.findFromDOM(cmEditor)!;
    ref.current?.jumpToLine(3, 6);
    const expectedLine = view.state.doc.line(3);
    expect(view.state.selection.main.anchor).toBe(expectedLine.from + 5);
    expect(view.state.selection.main.head).toBe(expectedLine.from + 5);

    // Out-of-range lines clamp safely to document bounds.
    ref.current?.jumpToLine(999, 50);
    expect(view.state.selection.main.anchor).toBe(view.state.doc.length);
  });
});
