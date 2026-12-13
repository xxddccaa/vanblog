import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import HelpTip from './index';

afterEach(() => {
  cleanup();
});

describe('HelpTip', () => {
  it('renders accessible trigger and reveals popover content on hover and focus', async () => {
    render(
      <HelpTip
        title="Export scope"
        content={<div>Includes articles, drafts, and site settings.</div>}
      />,
    );

    const trigger = screen.getByTestId('admin-help-tip');
    expect(trigger.getAttribute('aria-label')).toBe('Export scope');
    expect(trigger.getAttribute('tabindex')).toBe('0');

    fireEvent.mouseEnter(trigger);
    await waitFor(() => {
      expect(screen.getByText('Includes articles, drafts, and site settings.')).toBeTruthy();
    });

    fireEvent.mouseLeave(trigger);
    fireEvent.focus(trigger);
    await waitFor(() => {
      expect(screen.getByText('Export scope')).toBeTruthy();
    });
  });

  it('uses explicit ariaLabel override when provided', () => {
    render(<HelpTip ariaLabel="Custom help trigger" content="Short hint" />);
    expect(screen.getByRole('button', { name: 'Custom help trigger' })).toBeTruthy();
  });
});
