import { useState } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { DEFAULT_STYLE_CONFIG, STYLE_PRESETS, type StyleConfigV1 } from '@vanblog/style-engine';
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
  it('renders all 19 presets and emits the chosen preset config on click', () => {
    const onChange = vi.fn();
    render(
      <StyleWorkbench
        value={DEFAULT_STYLE_CONFIG}
        onChange={onChange}
        siteName="VanBlog Test"
      />,
    );

    for (const preset of STYLE_PRESETS) {
      const tile = screen.getByTestId(`preset-card-${preset.id}`);
      const selected = preset.id === DEFAULT_STYLE_CONFIG.presetId;
      expect(tile.getAttribute('aria-pressed')).toBe(String(selected));
      expect(tile.style.borderColor).toBe(selected ? 'var(--admin-accent)' : 'var(--admin-border)');
      if (selected) {
        expect(tile.style.backgroundColor).toBe('var(--admin-accent-soft)');
      }
    }

    const prismTile = screen.getByTestId('preset-card-obsidian-prism');
    expect(prismTile.style.height).toBe('100%');
    expect(prismTile.style.display).toBe('flex');
    expect(prismTile.style.flexDirection).toBe('column');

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

  it('preserves intermediate hex drafts under controlled parent updates and expands shorthand on blur', () => {
    const onChangeSpy = vi.fn();

    function ControlledHarness() {
      const [config, setConfig] = useState<StyleConfigV1>(DEFAULT_STYLE_CONFIG);
      return (
        <StyleWorkbench
          value={config}
          onChange={(next) => {
            onChangeSpy(next);
            setConfig(next);
          }}
        />
      );
    }

    render(<ControlledHarness />);
    fireEvent.click(screen.getByRole('tab', { name: '配色与微调' }));

    const accentInput = screen.getByLabelText('品牌主色 (accent) hex') as HTMLInputElement;
    const typingSteps = ['#', '#1', '#12', '#123', '#1234', '#12345'];
    for (const draft of typingSteps) {
      fireEvent.change(accentInput, { target: { value: draft } });
      expect(accentInput.value).toBe(draft);
      expect(onChangeSpy).not.toHaveBeenCalled();
    }

    fireEvent.change(accentInput, { target: { value: '#123456' } });
    expect(accentInput.value).toBe('#123456');
    expect(onChangeSpy).toHaveBeenCalledTimes(1);
    expect(onChangeSpy.mock.calls[0][0].customTokens?.light?.accent).toBe('#123456');

    fireEvent.change(accentInput, { target: { value: '#abc' } });
    expect(accentInput.value).toBe('#abc');
    expect(onChangeSpy).toHaveBeenCalledTimes(1);

    fireEvent.blur(accentInput);
    expect(onChangeSpy).toHaveBeenCalledTimes(2);
    expect(onChangeSpy.mock.calls[1][0].customTokens?.light?.accent).toBe('#aabbcc');
    expect(accentInput.value).toBe('#aabbcc');

    const colorPicker = screen.getByLabelText('品牌主色 (accent) picker') as HTMLInputElement;
    fireEvent.change(colorPicker, { target: { value: '#0f766e' } });
    expect(onChangeSpy).toHaveBeenCalledTimes(3);
    expect(onChangeSpy.mock.calls[2][0].customTokens?.light?.accent).toBe('#0f766e');
    expect(accentInput.value).toBe('#0f766e');
  });

  it('renders apple-clarity and linear-craft presets and wires top Save/Reset toolbar callbacks', () => {
    const onSave = vi.fn();
    const onReset = vi.fn();
    const onChange = vi.fn();

    render(
      <StyleWorkbench
        value={DEFAULT_STYLE_CONFIG}
        onChange={onChange}
        onSave={onSave}
        onReset={onReset}
      />,
    );

    expect(screen.getByTestId('preset-card-apple-clarity')).toBeTruthy();
    expect(screen.getByTestId('preset-card-linear-craft')).toBeTruthy();

    fireEvent.click(screen.getByTestId('style-workbench-save-btn'));
    fireEvent.click(screen.getByTestId('style-workbench-reset-btn'));

    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onReset).toHaveBeenCalledTimes(1);
  });

  it('renders curated presets with valid emitted configs and filters presets by default mode', () => {
    const onChange = vi.fn();
    render(<StyleWorkbench value={DEFAULT_STYLE_CONFIG} onChange={onChange} />);

    const curatedChecks = [
      {
        id: 'violet-bento',
        defaultMode: 'light',
        lightPaletteId: 'violet-bento-light',
        darkPaletteId: 'violet-bento-dark',
      },
      {
        id: 'catppuccin-lavender',
        defaultMode: 'dark',
        lightPaletteId: 'catppuccin-latte',
        darkPaletteId: 'catppuccin-mocha',
      },
      {
        id: 'rose-pine',
        defaultMode: 'light',
        lightPaletteId: 'rose-pine-dawn',
        darkPaletteId: 'rose-pine-moon',
      },
      {
        id: 'tokyo-night',
        defaultMode: 'dark',
        lightPaletteId: 'tokyo-day',
        darkPaletteId: 'tokyo-night-storm',
      },
    ] as const;

    curatedChecks.forEach((expected, index) => {
      fireEvent.click(screen.getByTestId(`preset-card-${expected.id}`));
      const emitted = onChange.mock.calls[index][0];
      expect(emitted.presetId).toBe(expected.id);
      expect(emitted.defaultMode).toBe(expected.defaultMode);
      expect(emitted.lightPaletteId).toBe(expected.lightPaletteId);
      expect(emitted.darkPaletteId).toBe(expected.darkPaletteId);
    });

    fireEvent.click(screen.getByText('默认亮色'));
    for (const preset of STYLE_PRESETS) {
      if (preset.config.defaultMode === 'light') {
        expect(screen.getByTestId(`preset-card-${preset.id}`)).toBeTruthy();
      } else {
        expect(screen.queryByTestId(`preset-card-${preset.id}`)).toBeNull();
      }
    }

    fireEvent.click(screen.getByText('默认暗色'));
    for (const preset of STYLE_PRESETS) {
      if (preset.config.defaultMode === 'dark') {
        expect(screen.getByTestId(`preset-card-${preset.id}`)).toBeTruthy();
      } else {
        expect(screen.queryByTestId(`preset-card-${preset.id}`)).toBeNull();
      }
    }

    fireEvent.click(screen.getByText(`全部 (${STYLE_PRESETS.length})`));
    for (const preset of STYLE_PRESETS) {
      expect(screen.getByTestId(`preset-card-${preset.id}`)).toBeTruthy();
    }
  });

  it('selects obsidian-prism preset and edits prose color overrides', () => {
    const onChangeSpy = vi.fn();

    function ControlledHarness() {
      const [config, setConfig] = useState<StyleConfigV1>(DEFAULT_STYLE_CONFIG);
      return (
        <StyleWorkbench
          value={config}
          onChange={(next) => {
            onChangeSpy(next);
            setConfig(next);
          }}
        />
      );
    }

    render(<ControlledHarness />);
    fireEvent.click(screen.getByTestId('preset-card-obsidian-prism'));
    expect(onChangeSpy).toHaveBeenCalledTimes(1);
    expect(onChangeSpy.mock.calls[0][0].presetId).toBe('obsidian-prism');
    expect(onChangeSpy.mock.calls[0][0].darkPaletteId).toBe('obsidian-prism');
    expect(onChangeSpy.mock.calls[0][0].defaultMode).toBe('dark');

    fireEvent.click(screen.getByRole('tab', { name: '配色与微调' }));
    const strongInput = screen.getByLabelText('加粗强调色 (mdStrong) hex') as HTMLInputElement;
    expect(strongInput.value).toBe('#f2cc60');

    fireEvent.change(strongInput, { target: { value: '#fde047' } });
    expect(onChangeSpy).toHaveBeenCalledTimes(2);
    expect(onChangeSpy.mock.calls[1][0].presetId).toBe('custom');
    expect(onChangeSpy.mock.calls[1][0].customTokens?.dark?.mdStrong).toBe('#fde047');

    const h4Input = screen.getByLabelText('四级标题色 (mdHeading4) hex') as HTMLInputElement;
    const h5Input = screen.getByLabelText('五级标题色 (mdHeading5) hex') as HTMLInputElement;
    const h6Input = screen.getByLabelText('六级标题色 (mdHeading6) hex') as HTMLInputElement;
    expect(h4Input.value).toBe('#ffa657');
    expect(h5Input.value).toBe('#7ee787');
    expect(h6Input.value).toBe('#ff7b72');

    fireEvent.change(h5Input, { target: { value: '#86efac' } });
    expect(onChangeSpy).toHaveBeenCalledTimes(3);
    expect(onChangeSpy.mock.calls[2][0].customTokens?.dark?.mdHeading5).toBe('#86efac');

    // Switching preview mode to light keeps the dark override isolated and edits light tokens separately.
    fireEvent.click(screen.getByText('预览亮色'));
    expect(
      (screen.getByLabelText('五级标题色 (mdHeading5) hex') as HTMLInputElement).value,
    ).toBe('#0f172a');
    fireEvent.change(screen.getByLabelText('五级标题色 (mdHeading5) hex'), {
      target: { value: '#15803d' },
    });
    expect(onChangeSpy).toHaveBeenCalledTimes(4);
    expect(onChangeSpy.mock.calls[3][0].customTokens?.dark?.mdHeading5).toBe('#86efac');
    expect(onChangeSpy.mock.calls[3][0].customTokens?.light?.mdHeading5).toBe('#15803d');
  });
});
