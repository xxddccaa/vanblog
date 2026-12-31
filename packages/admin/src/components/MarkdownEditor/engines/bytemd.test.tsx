import { cleanup, render } from '@testing-library/react';
import type React from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

const capturedProps: { uploadImages?: (files: File[]) => Promise<Array<{ url: string }>> } = {};

vi.mock('@bytemd/react', () => ({
  Editor: (props: any) => {
    capturedProps.uploadImages = props.uploadImages;
    return <div data-testid="mock-bytemd" />;
  },
}));
vi.mock('@bytemd/plugin-gfm', () => ({ default: () => ({}) }));
vi.mock('@bytemd/plugin-highlight-ssr', () => ({ default: () => ({}) }));
vi.mock('@bytemd/plugin-math-ssr', () => ({ default: () => ({}) }));
vi.mock('@umijs/max', () => ({
  useModel: () => ({ initialState: { settings: { navTheme: 'light' } } }),
}));
vi.mock('antd', () => ({
  Spin: ({ children }: any) => <div>{children}</div>,
}));
vi.mock('@/utils/markdownTheme', () => ({
  getMarkdownThemeId: () => 'default',
  useAdminMarkdownTheme: () => ({}),
}));
vi.mock('../../Editor/imgUpload', () => ({
  imgUploadPlugin: () => ({}),
  uploadImg: vi.fn(
    async (file: File) =>
      `/static/img/${encodeURI(file.name).replace(/\(/g, '%28').replace(/\)/g, '%29')}`,
  ),
}));
vi.mock('../../Editor/mermaidTheme', () => ({
  customMermaidPlugin: () => ({}),
  normalizeMermaidThemeMode: () => 'light',
}));
vi.mock('../../Editor/emoji', () => ({ emoji: () => ({}) }));
vi.mock('../../Editor/history', () => ({ historyIcon: () => ({}) }));
vi.mock('../../Editor/insertMore', () => ({ insertMore: () => ({}) }));
vi.mock('../../Editor/textColor', () => ({ textColor: () => ({}) }));
vi.mock('../../Editor/locales', () => ({ cn: {} }));
vi.mock('../../Editor/plugins/customContainer', () => ({ customContainer: () => ({}) }));
vi.mock('../../Editor/plugins/bracketMath', () => ({ bracketMathPlugin: () => ({}) }));
vi.mock('../../Editor/plugins/codeBlock', () => ({ customCodeBlock: () => ({}) }));
vi.mock('../../Editor/plugins/heading', () => ({ Heading: () => ({}) }));
vi.mock('../../Editor/plugins/linkTarget', () => ({ LinkTarget: () => ({}) }));
vi.mock('../../Editor/plugins/mermaidExport', () => ({ customMermaidExportPlugin: () => ({}) }));
vi.mock('../../Editor/plugins/diagrams', () => ({ diagramPlugin: () => ({}) }));
vi.mock('../../Editor/plugins/extendedSyntax', () => ({ extendedSyntaxPlugin: () => ({}) }));
vi.mock('../../Editor/plugins/htmlPreview', () => ({ htmlPreviewPlugin: () => ({}) }));
vi.mock('../../Editor/plugins/smartCodeBlock', () => ({ smartCodeBlock: () => ({}) }));
vi.mock('../../Editor/rawHTML', () => ({ default: () => ({}) }));
vi.mock('../../Editor/sanitize', () => ({ configureMarkdownSanitizeSchema: (s: any) => s }));
vi.mock('../plugins/sourceHover', () => ({ sourceHoverPlugin: () => ({}) }));
vi.mock('../plugins/slashCommands', () => ({
  mediaGalleryPlugin: () => ({}),
  slashCommandsPlugin: () => ({}),
}));
vi.mock('@/components/MediaGalleryModal', () => ({ default: () => null }));
vi.mock('../../Editor/index.less', () => ({}));
vi.mock('../../../style/code-dark.css', () => ({}));
vi.mock('../../../style/code-light.css', () => ({}));
vi.mock('../../../style/custom-container.css', () => ({}));
vi.mock('../../../style/github-markdown.css', () => ({}));
vi.mock('../../../style/html-preview.css', () => ({}));
vi.mock('bytemd/dist/index.css', () => ({}));
vi.mock('katex/dist/katex.css', () => ({}));

let BytemdEngine: React.ComponentType<any>;

beforeAll(async () => {
  BytemdEngine = (await import('./bytemd')).default;
}, 60000);

describe('BytemdEngine uploadImages', () => {
  afterEach(() => {
    cleanup();
    capturedProps.uploadImages = undefined;
  });

  it('does not double-encode percent-encoded Unicode, spaces, or parentheses', async () => {
    render(
      <BytemdEngine value="" onChange={vi.fn()} loading={false} setLoading={vi.fn()} />,
    );

    expect(capturedProps.uploadImages).toBeTypeOf('function');

    const singleFile = new File(['a'], '测试 图片 (1).png', { type: 'image/png' });
    const singleResult = await capturedProps.uploadImages!([singleFile]);
    expect(singleResult).toEqual([
      { url: '/static/img/%E6%B5%8B%E8%AF%95%20%E5%9B%BE%E7%89%87%20%281%29.png' },
    ]);
    expect(singleResult[0].url).not.toContain('%25');

    const secondFile = new File(['b'], '图 2.png', { type: 'image/png' });
    const batchResult = await capturedProps.uploadImages!([singleFile, secondFile]);
    expect(batchResult).toEqual([
      { url: '/static/img/%E6%B5%8B%E8%AF%95%20%E5%9B%BE%E7%89%87%20%281%29.png' },
      { url: '/static/img/%E5%9B%BE%202.png' },
    ]);
    expect(batchResult.every((item) => !item.url.includes('%25'))).toBe(true);
  });
});
