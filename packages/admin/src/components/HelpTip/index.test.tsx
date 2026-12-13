import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import HelpTip from './index';

const originalInnerWidth = window.innerWidth;
const originalInnerHeight = window.innerHeight;

function setViewportSize(width: number, height: number) {
  Object.defineProperty(window, 'innerWidth', {
    configurable: true,
    writable: true,
    value: width,
  });
  Object.defineProperty(window, 'innerHeight', {
    configurable: true,
    writable: true,
    value: height,
  });
}

afterEach(() => {
  cleanup();
  setViewportSize(originalInnerWidth, originalInnerHeight);
  vi.restoreAllMocks();
});

describe('HelpTip', () => {
  it('opens on independent keyboard focus, accepts Tab into scrollable content, and scrolls on ArrowDown/PageDown/End', async () => {
    render(
      <HelpTip
        title="Export scope"
        content={
          <div>
            {Array.from({ length: 20 }, (_, i) => (
              <p key={i}>Entry {i + 1}</p>
            ))}
          </div>
        }
      />,
    );

    const trigger = screen.getByTestId('admin-help-tip');
    expect(trigger.getAttribute('aria-label')).toBe('Export scope');
    expect(trigger.getAttribute('tabindex')).toBe('0');

    fireEvent.focus(trigger);

    const content = await waitFor(() => screen.getByTestId('admin-help-tip-content'));
    Object.defineProperty(content, 'scrollHeight', { configurable: true, value: 920 });
    Object.defineProperty(content, 'clientHeight', { configurable: true, value: 300 });
    content.scrollTop = 0;

    fireEvent.keyDown(trigger, { key: 'Tab' });
    expect(document.activeElement).toBe(content);

    fireEvent.keyDown(content, { key: 'ArrowDown' });
    expect(content.scrollTop).toBe(48);

    fireEvent.keyDown(content, { key: 'PageDown' });
    expect(content.scrollTop).toBe(288);

    fireEvent.keyDown(content, { key: 'End' });
    expect(content.scrollTop).toBe(620);

    fireEvent.keyDown(content, { key: 'Home' });
    expect(content.scrollTop).toBe(0);
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
  });

  it('keeps the popover open when moving focus into internal links and closes on Escape', async () => {
    render(
      <HelpTip
        title="Nav icons"
        content={
          <div>
            <span>Visit </span>
            <a href="https://www.iconfont.cn">iconfont.cn</a>
          </div>
        }
      />,
    );

    const trigger = screen.getByTestId('admin-help-tip');
    trigger.focus();
    fireEvent.focus(trigger);

    const content = await waitFor(() => screen.getByTestId('admin-help-tip-content'));
    fireEvent.keyDown(trigger, { key: 'Tab' });
    expect(document.activeElement).toBe(content);

    const link = screen.getByRole('link', { name: 'iconfont.cn' });
    fireEvent.blur(content, { relatedTarget: link });
    link.focus();
    fireEvent.focus(link);

    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(document.activeElement).toBe(link);
    expect(trigger.getAttribute('aria-expanded')).toBe('true');

    fireEvent.keyDown(link, { key: 'Escape' });
    await waitFor(() => {
      expect(trigger.getAttribute('aria-expanded')).toBe('false');
    });
    expect(document.activeElement).toBe(trigger);
  });

  it('clamps content maxWidth and maxHeight to narrow and short viewports', async () => {
    setViewportSize(375, 667);
    const { rerender } = render(
      <HelpTip title="Export scope" maxWidth={480} content={<div>Narrow viewport copy</div>} />,
    );

    const trigger = screen.getByTestId('admin-help-tip');
    fireEvent.mouseEnter(trigger);

    const narrowContent = await waitFor(() => screen.getByTestId('admin-help-tip-content'));
    expect(Number.parseInt(narrowContent.style.maxWidth, 10)).toBeLessThanOrEqual(375 - 48);

    setViewportSize(768, 320);
    vi.spyOn(trigger, 'getBoundingClientRect').mockReturnValue({
      top: 246,
      bottom: 264,
      left: 120,
      right: 134,
      width: 14,
      height: 18,
      x: 120,
      y: 246,
      toJSON: () => ({}),
    });
    rerender(
      <HelpTip title="Export scope" maxWidth={480} content={<div>Short viewport copy</div>} />,
    );
    fireEvent.resize(window);

    await waitFor(() => {
      expect(Number.parseInt(narrowContent.style.maxHeight, 10)).toBeLessThanOrEqual(246 - 12 - 84);
    });
  });

  it('uses explicit ariaLabel override and opens on hover', async () => {
    render(<HelpTip ariaLabel="Custom help trigger" content="Short hint" />);
    const trigger = screen.getByRole('button', { name: 'Custom help trigger' });
    fireEvent.mouseEnter(trigger);
    await waitFor(() => {
      expect(screen.getByText('Short hint')).toBeTruthy();
    });
  });

  it('keeps popover open across touch mouseenter, focus, and click sequence and closes on outside pointerdown', async () => {
    render(
      <div>
        <HelpTip title="Export scope" content={<div>Touch content</div>} />
        <button type="button">Outside target</button>
      </div>,
    );

    const trigger = screen.getByTestId('admin-help-tip');
    fireEvent.mouseEnter(trigger);
    trigger.focus();
    fireEvent.focus(trigger);
    fireEvent.click(trigger);

    await waitFor(() => {
      expect(trigger.getAttribute('aria-expanded')).toBe('true');
      expect(screen.getByText('Touch content')).toBeTruthy();
    });

    const outside = screen.getByRole('button', { name: 'Outside target' });
    fireEvent.pointerDown(outside);

    await waitFor(() => {
      expect(trigger.getAttribute('aria-expanded')).toBe('false');
    });
  });

  it('keeps popover open when moving mouse onto popover title without keyboard focus', async () => {
    render(<HelpTip title="Popover title bar" content={<div>Body copy</div>} />);

    const trigger = screen.getByTestId('admin-help-tip');
    fireEvent.mouseEnter(trigger);

    const titleEl = await waitFor(() => screen.getByText('Popover title bar'));
    const popoverRoot = titleEl.closest('.ant-popover') as HTMLElement;
    expect(popoverRoot).toBeTruthy();

    fireEvent.mouseLeave(trigger);
    fireEvent.mouseEnter(titleEl);

    await new Promise((resolve) => setTimeout(resolve, 260));
    expect(trigger.getAttribute('aria-expanded')).toBe('true');

    fireEvent.mouseLeave(popoverRoot);
    await waitFor(
      () => {
        expect(trigger.getAttribute('aria-expanded')).toBe('false');
      },
      { timeout: 1000 },
    );
  });
});
