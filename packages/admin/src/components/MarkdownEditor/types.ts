import type { AdminEditorPreviewMode } from '@vanblog/style-engine';
import type { MarkdownThemeConfig } from '@/utils/markdownTheme';

export type MarkdownEditorProps = {
  value: string;
  onChange: (value: string) => void;
  loading: boolean;
  setLoading: (loading: boolean) => void;
  themeConfig?: MarkdownThemeConfig;
  codeMaxLines?: number;
  /** Live source hover sync toggle (enabled by default). */
  sourceHover?: boolean;
  /** Optional override for right-hand preview styling mode. */
  previewMode?: AdminEditorPreviewMode;
};

export type EditorEngine = 'milkdown' | 'bytemd';

export type CustomContainerType = 'info' | 'note' | 'warning' | 'danger' | 'tip';

export type TextRange = {
  start: number;
  end: number;
};
