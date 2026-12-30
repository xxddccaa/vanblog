import type { BytemdAction, BytemdPlugin } from 'bytemd';
import { describe, expect, it } from 'vitest';
import { insertMore } from '../insertMore';
import { customMermaidPlugin } from '../mermaidTheme';
import { textColor } from '../textColor';
import { customContainer } from './customContainer';
import { diagramPlugin } from './diagrams';
import { extendedSyntaxPlugin } from './extendedSyntax';
import { htmlPreviewPlugin } from './htmlPreview';

function collectCheatsheetActions(actions: BytemdAction[] = []): BytemdAction[] {
  const result: BytemdAction[] = [];
  actions.forEach((action) => {
    if (action.handler?.type === 'dropdown') {
      result.push(...collectCheatsheetActions(action.handler.actions));
    }
    if (action.cheatsheet) {
      result.push(action);
    }
  });
  return result;
}

describe('Admin ByteMD help cheatsheet coverage', () => {
  it('registers cheatsheet entries and SVG icons for all custom editor syntaxes', () => {
    const plugins: BytemdPlugin[] = [
      customContainer(),
      customMermaidPlugin('light'),
      diagramPlugin('light', { withActions: true }),
      extendedSyntaxPlugin({ withActions: true }),
      textColor(),
      insertMore(),
      htmlPreviewPlugin('light', { withActions: true }),
    ];

    const leftActions = plugins.flatMap((plugin) =>
      (plugin.actions || []).filter((action) => action.position !== 'right'),
    );
    const helpItems = collectCheatsheetActions(leftActions);
    const cheatsheets = helpItems.map((item) => item.cheatsheet);

    expect(cheatsheets).toContain('```html-preview');
    expect(cheatsheets).toContain('```wavedrom');
    expect(cheatsheets).toContain('==高亮==');
    expect(cheatsheets).toContain('~下标~');
    expect(cheatsheets).toContain('^上标^');
    expect(cheatsheets).toContain('*[缩写]: 说明');
    expect(cheatsheets).toContain('<!-- more -->');
    expect(cheatsheets).toContain('<span style="color:...">文本</span>');
    expect(cheatsheets).toContain(':::info{title="标题"}');
    expect(cheatsheets).toContain('```mermaid');

    // ByteMD renders action.icon via innerHTML in the Help sidebar, so every entry must provide an SVG icon.
    helpItems.forEach((item) => {
      expect(typeof item.icon).toBe('string');
      expect(item.icon).toContain('<svg');
    });
  });

  it('omits editor actions by default for viewer-only usages', () => {
    expect(htmlPreviewPlugin('light').actions).toBeUndefined();
    expect(diagramPlugin('light').actions).toBeUndefined();
    expect(extendedSyntaxPlugin().actions).toBeUndefined();
  });
});
