import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { DEFAULT_STYLE_CONFIG, STYLE_PRESETS } from '@vanblog/style-engine';
import StyleWorkbench from './index';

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

describe('StyleWorkbench', () => {
  it('renders all 8 presets and emits the chosen preset config on click', () => {
    const onChange = vi.fn();
    render(
      <StyleWorkbench
        value={DEFAULT_STYLE_CONFIG}
        onChange={onChange}
        siteName="VanBlog Test"
      />,
    );

    for (const preset of STYLE_PRESETS) {
      expect(screen.getByTestId(`preset-card-${preset.id}`)).toBeTruthy();
    }

    fireEvent.click(screen.getByTestId('preset-card-geek-terminal'));

    expect(onChange).toHaveBeenCalledTimes(1);
    const emitted = onChange.mock.calls[0][0];
    expect(emitted.presetId).toBe('geek-terminal');
    expect(emitted.darkPaletteId).toBe('obsidian-emerald');
    expect(emitted.defaultMode).toBe('dark');
  });

  it('rejects CSS-injection JSON without emitting changes and applies valid JSON cleanly', () => {
    const onChange = vi.fn();
    render(<StyleWorkbench value={DEFAULT_STYLE_CONFIG} onChange={onChange} />);

    fireEvent.click(screen.getByRole('tab', { name: 'JSON 导入导出' }));

    const textarea = screen.getByTestId('style-json-textarea') as HTMLTextAreaElement;
    const applyBtn = screen.getByTestId('apply-style-json-btn');

    const maliciousPayload = JSON.stringify({
      ...DEFAULT_STYLE_CONFIG,
      customTokens: {
        light: {
          bg: '#ffffff; } body { display: none',
        },
      },
    });
    fireEvent.change(textarea, { target: { value: maliciousPayload } });
    fireEvent.click(applyBtn);

    expect(screen.getByTestId('json-validation-error')).toBeTruthy();
    expect(onChange).not.toHaveBeenCalled();

    const validPreset = STYLE_PRESETS.find((item) => item.id === 'nordic-citron')!;
    fireEvent.change(textarea, { target: { value: JSON.stringify(validPreset.config, null, 2) } });
    fireEvent.click(applyBtn);

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0][0].presetId).toBe('nordic-citron');
    expect(onChange.mock.calls[0][0].lightPaletteId).toBe('ice-citron');
  });

  it('shows WCAG AA contrast warning when custom overrides create low contrast', () => {
    const lowContrastConfig = {
      ...DEFAULT_STYLE_CONFIG,
      presetId: 'custom',
      customTokens: {
        light: {
          bg: '#ffffff',
          ink: '#f5f5f5',
        },
      },
    };

    render(<StyleWorkbench value={lowContrastConfig} onChange={vi.fn()} />);

    expect(screen.getByTestId('contrast-audit-warning')).toBeTruthy();
    expect(screen.queryByTestId('contrast-audit-pass')).toBeNull();
  });
});
