import { QuestionCircleOutlined } from '@ant-design/icons';
import { Popover, type PopoverProps } from 'antd';
import type React from 'react';

export interface HelpTipProps {
  title?: React.ReactNode;
  content: React.ReactNode;
  placement?: PopoverProps['placement'];
  maxWidth?: number;
  ariaLabel?: string;
  style?: React.CSSProperties;
}

export default function HelpTip({
  title,
  content,
  placement = 'bottomLeft',
  maxWidth = 420,
  ariaLabel,
  style,
}: HelpTipProps) {
  const resolvedLabel = ariaLabel || (typeof title === 'string' && title ? title : '查看说明');

  return (
    <Popover
      trigger={['hover', 'focus']}
      placement={placement}
      title={title}
      overlayStyle={{ maxWidth: `min(92vw, ${maxWidth + 32}px)` }}
      content={
        <div
          className="admin-help-tip-content"
          style={{
            maxWidth,
            maxHeight: 360,
            overflowY: 'auto',
            fontSize: 13,
            lineHeight: 1.6,
          }}
        >
          {content}
        </div>
      }
    >
      <span
        role="button"
        tabIndex={0}
        aria-label={resolvedLabel}
        data-testid="admin-help-tip"
        className="admin-help-tip-trigger"
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          marginLeft: 6,
          color: 'inherit',
          opacity: 0.48,
          cursor: 'help',
          verticalAlign: 'middle',
          transition: 'opacity 0.15s ease',
          ...style,
        }}
      >
        <QuestionCircleOutlined style={{ fontSize: 13 }} />
      </span>
    </Popover>
  );
}
