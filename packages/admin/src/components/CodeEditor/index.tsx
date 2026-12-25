import { indentWithTab } from '@codemirror/commands';
import { css } from '@codemirror/lang-css';
import { html } from '@codemirror/lang-html';
import { javascript } from '@codemirror/lang-javascript';
import { json } from '@codemirror/lang-json';
import { Annotation, Compartment, EditorState, type Extension } from '@codemirror/state';
import { oneDark } from '@codemirror/theme-one-dark';
import { EditorView, keymap } from '@codemirror/view';
import { useModel } from '@umijs/max';
import { basicSetup } from 'codemirror';
import type React from 'react';
import { useEffect, useRef } from 'react';

export interface CodeEditorProps {
  value: string;
  onChange: (value: string) => void;
  language: string;
  width?: number;
  height?: string | number;
  style?: React.CSSProperties;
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

export default function CodeEditor({
  style,
  width,
  height,
  language,
  onChange,
  value,
}: CodeEditorProps) {
  const { initialState } = useModel('@@initialState');
  const isDark = initialState?.settings?.navTheme !== 'light';
  const normalizedLanguage = normalizeCodeLanguage(language);
  const normalizedValue = value ?? '';

  const containerRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const languageCompartmentRef = useRef(new Compartment());
  const themeCompartmentRef = useRef(new Compartment());

  const onChangeRef = useRef(onChange);
  const latestValueRef = useRef(normalizedValue);
  const latestLanguageRef = useRef(language);
  const latestIsDarkRef = useRef(isDark);

  onChangeRef.current = onChange;
  latestValueRef.current = normalizedValue;
  latestLanguageRef.current = language;
  latestIsDarkRef.current = isDark;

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
    view.dispatch({
      changes: { from: 0, to: currentValue.length, insert: normalizedValue },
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

  const editorHostStyle: React.CSSProperties = {
    width: toCssSize(width) ?? '100%',
    height: toCssSize(height) ?? '100%',
    overflow: 'hidden',
  };

  return (
    <div style={style}>
      <div
        ref={containerRef}
        data-testid="code-editor"
        data-language={normalizedLanguage}
        data-theme={isDark ? 'dark' : 'light'}
        style={editorHostStyle}
      />
    </div>
  );
}
