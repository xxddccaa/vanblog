import fs from 'node:fs';
import path from 'node:path';
import postcss from 'postcss';
import { describe, expect, it } from 'vitest';
import { renderMarkdownToHtml } from '../utils/renderMarkdown';

const repoRoot = path.resolve(__dirname, '../../..');
const readRepoFile = (relativePath: string) =>
  fs.readFileSync(path.join(repoRoot, relativePath), 'utf8');

const expectCenteredScrollableTable = (relativePath: string) => {
  const css = readRepoFile(relativePath);
  const tableRule = css.match(/\.markdown-body table\s*\{[\s\S]*?\}/)?.[0];

  expect(tableRule).toBeDefined();
  expect(tableRule).toMatch(/display:\s*block(?:\s*!important)?;/);
  expect(tableRule).toMatch(/width:\s*fit-content(?:\s*!important)?;/);
  expect(tableRule).toMatch(/max-width:\s*100%(?:\s*!important)?;/);
  expect(tableRule).toMatch(/margin-right:\s*auto(?:\s*!important)?;/);
  expect(tableRule).toMatch(/margin-left:\s*auto(?:\s*!important)?;/);
  expect(tableRule).toMatch(/overflow-x:\s*auto(?:\s*!important)?;/);
};

describe('Markdown table layout', () => {
  it('keeps website, public and admin base table styles aligned', () => {
    [
      'packages/website/styles/github-markdown.css',
      'packages/website/public/markdown.css',
      'packages/admin/src/style/github-markdown.css',
    ].forEach(expectCenteredScrollableTable);
  });

  it('lets desktop tables size naturally while preserving narrow-viewport scrolling in markdown-tokens.css', () => {
    const root = postcss.parse(readRepoFile('packages/website/styles/markdown-tokens.css'));
    const readRuleDecls = (selector: string, mobile = false) => {
      const decls: Record<string, string> = {};
      root.walkRules((rule) => {
        const inMobile =
          rule.parent?.type === 'atrule' &&
          rule.parent.name === 'media' &&
          rule.parent.params.includes('max-width: 640px');
        if (inMobile !== mobile) return;
        if (rule.selectors.length === 1 && rule.selectors[0] === selector) {
          rule.walkDecls((decl) => {
            decls[decl.prop] = decl.value;
          });
        }
      });
      return decls;
    };

    const desktopTable = readRuleDecls('.markdown-body table');
    expect(desktopTable).toMatchObject({
      display: 'block',
      width: 'fit-content',
      'max-width': '100%',
      'margin-right': 'auto',
      'margin-left': 'auto',
      'overflow-x': 'auto',
    });
    expect(desktopTable['min-width']).toBeUndefined();
    expect(readRuleDecls('.markdown-body table th')['white-space']).toBeUndefined();
    expect(readRuleDecls('.markdown-body table td')['min-width']).toBeUndefined();
    expect(readRuleDecls('.markdown-body table th', true)['white-space']).toBe('nowrap');
    expect(readRuleDecls('.markdown-body table td', true)['min-width']).toBe('5.5rem');
  });

  it('allows block KaTeX formulas to scroll horizontally without clipping', () => {
    const css = readRepoFile('packages/website/styles/markdown-tokens.css');
    const katexRule = css.match(/\.markdown-body \.katex-display\s*\{[\s\S]*?\}/)?.[0];

    expect(katexRule).toBeDefined();
    expect(katexRule).toMatch(/max-width:\s*100%;/);
    expect(katexRule).toMatch(/overflow-x:\s*auto;/);
    expect(katexRule).toMatch(/overflow-y:\s*hidden;/);
  });

  it('renders both compact and rich Markdown tables without losing structure', () => {
    const html = renderMarkdownToHtml([
      '| 核心问题 | 对应研究方向（英文） | 中文含义与实际要解决的问题 |',
      '|---|---|---|',
      '| Agent 能不能持续把复杂任务做完？ | **Long-Horizon Agent Runtime**<br>**Task State Management** | **长任务运行时。** 解决上下文丢失问题。 |',
      '| Agent 应该怎么做？ | Planning、Decision Policy | 规划与决策。 |',
    ].join('\n'));

    expect(html).toContain('<table>');
    expect(html).toContain('<thead>');
    expect(html).toContain('<tbody>');
    expect(html).toContain('<strong>Long-Horizon Agent Runtime</strong><br>');
    expect((html.match(/<tr>/g) || []).length).toBe(3);
    expect((html.match(/<td>/g) || []).length).toBe(6);
  });
});
