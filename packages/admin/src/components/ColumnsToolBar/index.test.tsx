import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import ColumnsToolBar from './index';

describe('ColumnsToolBar', () => {
  it('renders centered more-action trigger without hardcoded vertical offset', () => {
    render(
      <ColumnsToolBar
        outs={[<a key="edit">编辑</a>]}
        nodes={[<a key="delete">删除</a>]}
      />,
    );

    const trigger = screen.getByLabelText('更多操作');
    expect(trigger.classList.contains('more-hover')).toBe(true);
    const svg = trigger.querySelector('svg');
    expect(svg).not.toBeNull();
    expect(svg?.getAttribute('style')).toBeNull();
  });
});
