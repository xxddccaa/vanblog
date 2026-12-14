import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  ADMIN_STYLE_PRESETS,
  DEFAULT_ADMIN_STYLE_CONFIG,
} from '@vanblog/style-engine';
import AdminStyleWorkbench from './index';

beforeAll(() => {
  if (typeof window.ResizeObserver === 'undefined') {
    class MockResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
    (window as any).ResizeObserver = MockResizeObserver;
  }
});

afterEach(() => {
  cleanup();
});

describe('AdminStyleWorkbench', () => {
  it('renders every preset card and emits updated config on click', () => {
    const onChange = vi.fn();
    render(<AdminStyleWorkbench value={DEFAULT_ADMIN_STYLE_CONFIG} onChange={onChange} />);

    expect(ADMIN_STYLE_PRESETS).toHaveLength(18);
    ADMIN_STYLE_PRESETS.forEach((preset) => {
      expect(screen.getByTestId(`admin-preset-card-${preset.id}`)).toBeTruthy();
    });

    fireEvent.click(screen.getByTestId('admin-preset-card-linear-graphite'));

    expect(onChange).toHaveBeenCalledTimes(1);
    const nextConfig = onChange.mock.calls[0][0];
    expect(nextConfig.presetId).toBe('linear-graphite');
    expect(nextConfig.chrome.elevation).toBe('bordered');
    expect(nextConfig.chrome.density).toBe('compact');
    expect(nextConfig.chrome.shellLayout).toBe('classic');
    expect(nextConfig.editor.codeTheme).toBe('github-clean');
  });

  it('filters preset cards by category and constrains filter overflow for narrow viewports', () => {
    const onChange = vi.fn();
    render(<AdminStyleWorkbench value={DEFAULT_ADMIN_STYLE_CONFIG} onChange={onChange} />);

    const scrollContainer = screen.getByTestId('admin-preset-category-filter-scroll');
    expect(scrollContainer.style.overflowX).toBe('auto');
    expect(scrollContainer.style.maxWidth).toBe('100%');
    expect(scrollContainer.style.minWidth).toBe('0px');
    expect(screen.getByTestId('admin-preset-category-filter')).toBeTruthy();

    fireEvent.click(screen.getByText(/写作护眼/));
    expect(screen.getByTestId('admin-preset-card-rose-pine')).toBeTruthy();
    expect(screen.queryByTestId('admin-preset-card-macos-studio')).toBeNull();

    fireEvent.click(screen.getByText(/色彩个性/));
    const catppuccinCard = screen.getByTestId('admin-preset-card-catppuccin-lavender');
    expect(catppuccinCard).toBeTruthy();
    expect(screen.queryByTestId('admin-preset-card-rose-pine')).toBeNull();

    fireEvent.click(catppuccinCard);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0][0].presetId).toBe('catppuccin-lavender');
    expect(onChange.mock.calls[0][0].editor.codeTheme).toBe('catppuccin');
  });

  it('switches shell layout and brutal elevation through the chrome tab', () => {
    const onChange = vi.fn();
    render(<AdminStyleWorkbench value={DEFAULT_ADMIN_STYLE_CONFIG} onChange={onChange} />);

    fireEvent.click(screen.getByRole('tab', { name: '材质与密度' }));

    expect(screen.getByTestId('admin-chrome-elevation-brutal')).toBeTruthy();

    fireEvent.click(screen.getByTestId('admin-chrome-shell-classic'));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0][0].chrome.shellLayout).toBe('classic');

    onChange.mockClear();
    fireEvent.click(screen.getByTestId('admin-chrome-shell-floating'));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0][0].chrome.shellLayout).toBe('floating');

    onChange.mockClear();
    fireEvent.click(screen.getByTestId('admin-chrome-elevation-brutal'));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0][0].chrome.elevation).toBe('brutal');
  });

  it('rejects invalid JSON payloads and accepts valid JSON config import', () => {
    const onChange = vi.fn();
    render(<AdminStyleWorkbench value={DEFAULT_ADMIN_STYLE_CONFIG} onChange={onChange} />);

    fireEvent.click(screen.getByRole('tab', { name: 'JSON 导入导出' }));

    const textarea = screen.getByTestId('admin-style-json-textarea') as HTMLTextAreaElement;
    const applyBtn = screen.getByTestId('apply-admin-style-json-btn');

    fireEvent.change(textarea, {
      target: {
        value: JSON.stringify({
          ...DEFAULT_ADMIN_STYLE_CONFIG,
          customTokens: {
            light: { accent: '#fff; background: url(bad)' },
          },
        }),
      },
    });
    fireEvent.click(applyBtn);

    expect(screen.getByTestId('admin-json-validation-error')).toBeTruthy();
    expect(onChange).not.toHaveBeenCalled();

    const warmPreset = ADMIN_STYLE_PRESETS.find((item) => item.id === 'warm-paper')!;
    fireEvent.change(textarea, {
      target: { value: JSON.stringify(warmPreset.config, null, 2) },
    });
    fireEvent.click(applyBtn);

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0][0].presetId).toBe('warm-paper');
  });

  it('displays WCAG contrast warning for unreadable overrides and wires save/revert/reset controls', () => {
    const onSave = vi.fn();
    const onRevert = vi.fn();
    const onResetDefault = vi.fn();

    render(
      <AdminStyleWorkbench
        value={{
          ...DEFAULT_ADMIN_STYLE_CONFIG,
          presetId: 'custom',
          customTokens: {
            light: {
              surface: '#ffffff',
              ink: '#fefefe',
            },
          },
        }}
        onChange={vi.fn()}
        isDirty
        onSave={onSave}
        onRevert={onRevert}
        onResetDefault={onResetDefault}
      />,
    );

    expect(screen.getByTestId('admin-contrast-audit-warning')).toBeTruthy();

    fireEvent.click(screen.getByTestId('admin-style-save-btn'));
    fireEvent.click(screen.getByTestId('admin-style-revert-btn'));
    fireEvent.click(screen.getByTestId('admin-style-reset-default-btn'));

    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onRevert).toHaveBeenCalledTimes(1);
    expect(onResetDefault).toHaveBeenCalledTimes(1);
  });

  it('updates editor preview mode and chrome settings cleanly', () => {
    const onChange = vi.fn();
    render(<AdminStyleWorkbench value={DEFAULT_ADMIN_STYLE_CONFIG} onChange={onChange} />);

    fireEvent.click(screen.getByRole('tab', { name: '写作与预览' }));

    const minMark = screen.getByText('64ch 紧凑');
    const maxMark = screen.getByText('96ch 全幅');
    expect(minMark.style.transform).toBe('translateX(0%)');
    expect(maxMark.style.transform).toBe('translateX(-100%)');

    fireEvent.click(screen.getByTestId('admin-editor-preview-writing-paper'));

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0][0].editor.previewMode).toBe('writing-paper');

    fireEvent.click(screen.getByRole('tab', { name: '材质与密度' }));
    fireEvent.click(screen.getByTestId('admin-chrome-radius-sharp'));

    expect(onChange).toHaveBeenCalledTimes(2);
    expect(onChange.mock.calls[1][0].chrome.radius).toBe('sharp');
  });
});
