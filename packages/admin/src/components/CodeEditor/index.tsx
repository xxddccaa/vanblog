import { indentWithTab } from '@codemirror/commands';
import { css } from '@codemirror/lang-css';
import { html } from '@codemirror/lang-html';
import { javascript } from '@codemirror/lang-javascript';
import { json } from '@codemirror/lang-json';
import { Annotation, Compartment, EditorState, type Extension } from '@codemirror/state';
import { oneDark } from '@codemirror/theme-one-dark';
import { resolveAdminThemeMode } from '@/utils/adminTheme';
import { EditorView, keymap, placeholder as cmPlaceholder } from '@codemirror/view';
import { useModel } from '@umijs/max';
import { basicSetup } from 'codemirror';
import type React from 'react';
import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';

export interface CodeEditorHandle {
  jumpToLine: (line: number, column?: number) => void;
  focus: () => void;
}

export interface CodeEditorProps {
  value: string;
  onChange: (value: string) => void;
  language: string;
  width?: number;
  height?: string | number;
  style?: React.CSSProperties;
  placeholder?: string;
  dataTestId?: string;
}

const ExternalSyncAnnotation = Annotation.define<boolean>();

const baseEditorTheme = EditorView.theme({
  '&': {
    width: '100%',
    height: '100%',
    fontSize: '14px',
  },
  '.cm-scroller': {
    overflow: 'auto',
    fontFamily:
      "var(--admin-font-mono, 'JetBrains Mono', 'SFMono-Regular', Menlo, Consolas, monospace)",
  },
});

const lightEditorTheme = EditorView.theme({
  '&': {
    backgroundColor: '#ffffff',
    color: '#1f2328',
  },
  '.cm-gutters': {
    backgroundColor: '#f6f8fa',
    color: '#6e7781',
    borderRight: '1px solid #d0d7de',
  },
});

function toCssSize(size?: string | number): string | undefined {
  if (typeof size === 'number') {
    return `${size}px`;
  }
  if (typeof size === 'string' && size.trim()) {
    return size;
  }
  return undefined;
}

export function normalizeCodeLanguage(language?: string): string {
  const normalized = (language || '').trim().toLowerCase();
  switch (normalized) {
    case 'css':
    case 'less':
    case 'scss':
      return 'css';
    case 'html':
    case 'htm':
      return 'html';
    case 'json':
      return 'json';
    case 'js':
    case 'jsx':
    case 'javascript':
      return 'javascript';
    case 'ts':
    case 'tsx':
    case 'typescript':
      return 'typescript';
    default:
      return normalized || 'plaintext';
  }
}

export function getLanguageExtension(language?: string): Extension {
  switch (normalizeCodeLanguage(language)) {
    case 'css':
      return css();
    case 'html':
      return html();
    case 'json':
      return json();
    case 'javascript':
      return javascript({ jsx: true });
    case 'typescript':
      return javascript({ typescript: true, jsx: true });
    default:
      return [];
  }
}

function isHighSurrogate(code: number): boolean {
  return code >= 0xd800 && code <= 0xdbff;
}

function isLowSurrogate(code: number): boolean {
  return code >= 0xdc00 && code <= 0xdfff;
}

function clampUtf16Offset(text: string, offset: number): number {
  const clamped = Math.min(Math.max(0, offset), text.length);
  if (
    clamped > 0 &&
    clamped < text.length &&
    isLowSurrogate(text.charCodeAt(clamped)) &&
    isHighSurrogate(text.charCodeAt(clamped - 1))
  ) {
    return clamped - 1;
  }
  return clamped;
}

function computeTextDiff(current: string, next: string) {
  let start = 0;
  const minLength = Math.min(current.length, next.length);
  while (start < minLength && current.charCodeAt(start) === next.charCodeAt(start)) {
    start += 1;
  }

  // Never split a UTF-16 surrogate pair at the prefix boundary.
  if (
    start > 0 &&
    ((start < current.length &&
      isHighSurrogate(current.charCodeAt(start - 1)) &&
      isLowSurrogate(current.charCodeAt(start))) ||
      (start < next.length &&
        isHighSurrogate(next.charCodeAt(start - 1)) &&
        isLowSurrogate(next.charCodeAt(start))))
  ) {
    start -= 1;
  }

  let currentEnd = current.length;
  let nextEnd = next.length;
  while (
    currentEnd > start &&
    nextEnd > start &&
    current.charCodeAt(currentEnd - 1) === next.charCodeAt(nextEnd - 1)
  ) {
    currentEnd -= 1;
    nextEnd -= 1;
  }

  // Never split a UTF-16 surrogate pair at the suffix boundary.
  if (
    (currentEnd > 0 &&
      currentEnd < current.length &&
      isHighSurrogate(current.charCodeAt(currentEnd - 1)) &&
      isLowSurrogate(current.charCodeAt(currentEnd))) ||
    (nextEnd > 0 &&
      nextEnd < next.length &&
      isHighSurrogate(next.charCodeAt(nextEnd - 1)) &&
      isLowSurrogate(next.charCodeAt(nextEnd)))
  ) {
    currentEnd += 1;
    nextEnd += 1;
  }

  return {
    from: start,
    to: currentEnd,
    insert: next.slice(start, nextEnd),
  };
}

const CodeEditor = forwardRef<CodeEditorHandle, CodeEditorProps>(function CodeEditor(
  { style, width, height, language, onChange, value, placeholder, dataTestId },
  ref,
) {
  const { initialState } = useModel('@@initialState') || {};
  const isDark = resolveAdminThemeMode(initialState?.settings?.navTheme) === 'dark';
  const normalizedLanguage = normalizeCodeLanguage(language);
  const normalizedValue = value ?? '';

  const containerRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const languageCompartmentRef = useRef(new Compartment());
  const themeCompartmentRef = useRef(new Compartment());
  const placeholderCompartmentRef = useRef(new Compartment());

  const onChangeRef = useRef(onChange);
  const latestValueRef = useRef(normalizedValue);
  const latestLanguageRef = useRef(language);
  const latestIsDarkRef = useRef(isDark);
  const latestPlaceholderRef = useRef(placeholder);

  onChangeRef.current = onChange;
  latestValueRef.current = normalizedValue;
  latestLanguageRef.current = language;
  latestIsDarkRef.current = isDark;
  latestPlaceholderRef.current = placeholder;

  useImperativeHandle(
    ref,
    () => ({
      jumpToLine(line: number, column = 1) {
        const view = viewRef.current;
        if (!view) {
          return;
        }
        const totalLines = view.state.doc.lines;
        const safeLineNumber = Math.min(Math.max(1, Math.floor(line || 1)), totalLines);
        const lineInfo = view.state.doc.line(safeLineNumber);
        const safeColumnOffset = Math.min(
          Math.max(0, Math.floor((column || 1) - 1)),
          lineInfo.length,
        );
        const targetPos = clampUtf16Offset(view.state.doc.toString(), lineInfo.from + safeColumnOffset);
        view.dispatch({
          selection: { anchor: targetPos, head: targetPos },
          effects: EditorView.scrollIntoView(targetPos, { y: 'center' }),
        });
        view.focus();
      },
      focus() {
        viewRef.current?.focus();
      },
    }),
    [],
  );

  useEffect(() => {
    const container = containerRef.current;
    if (!container) {
      return undefined;
    }

    const state = EditorState.create({
      doc: latestValueRef.current,
      extensions: [
        basicSetup,
        keymap.of([indentWithTab]),
        baseEditorTheme,
        languageCompartmentRef.current.of(getLanguageExtension(latestLanguageRef.current)),
        themeCompartmentRef.current.of(latestIsDarkRef.current ? oneDark : lightEditorTheme),
        placeholderCompartmentRef.current.of(
          latestPlaceholderRef.current ? cmPlaceholder(latestPlaceholderRef.current) : [],
        ),
        EditorView.updateListener.of((update) => {
          if (!update.docChanged) {
            return;
          }
          // Skip controlled prop sync transactions so switching tabs/files never emits a redundant onChange.
          if (update.transactions.some((tr) => tr.annotation(ExternalSyncAnnotation))) {
            return;
          }
          onChangeRef.current?.(update.state.doc.toString());
        }),
      ],
    });

    const view = new EditorView({
      state,
      parent: container,
    });
    viewRef.current = view;

    return () => {
      view.destroy();
      viewRef.current = null;
    };
  }, []);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) {
      return;
    }
    const currentValue = view.state.doc.toString();
    if (normalizedValue === currentValue) {
      return;
    }
    const change = computeTextDiff(currentValue, normalizedValue);
    const { anchor, head } = view.state.selection.main;
    view.dispatch({
      changes: change,
      selection: {
        anchor: clampUtf16Offset(normalizedValue, anchor),
        head: clampUtf16Offset(normalizedValue, head),
      },
      annotations: ExternalSyncAnnotation.of(true),
    });
  }, [normalizedValue]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) {
      return;
    }
    view.dispatch({
      effects: languageCompartmentRef.current.reconfigure(getLanguageExtension(language)),
    });
  }, [language]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) {
      return;
    }
    view.dispatch({
      effects: themeCompartmentRef.current.reconfigure(isDark ? oneDark : lightEditorTheme),
    });
  }, [isDark]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) {
      return;
    }
    view.dispatch({
      effects: placeholderCompartmentRef.current.reconfigure(
        placeholder ? cmPlaceholder(placeholder) : [],
      ),
    });
  }, [placeholder]);

  const editorHostStyle: React.CSSProperties = {
    width: toCssSize(width) ?? '100%',
    height: toCssSize(height) ?? '100%',
    overflow: 'hidden',
  };

  return (
    <div style={style}>
      <div
        ref={containerRef}
        data-testid={dataTestId || 'code-editor'}
        data-language={normalizedLanguage}
        data-theme={isDark ? 'dark' : 'light'}
        style={editorHostStyle}
      />
    </div>
  );
});

export default CodeEditor;
