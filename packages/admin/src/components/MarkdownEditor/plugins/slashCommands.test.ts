import { describe, expect, it } from 'vitest';
import { filterSlashCommands, SLASH_COMMAND_ITEMS } from './slashCommands';

describe('MarkdownEditor slash commands', () => {
  it('returns all commands for empty query and matches by id, label, or keyword', () => {
    expect(filterSlashCommands('')).toHaveLength(SLASH_COMMAND_ITEMS.length);
    expect(filterSlashCommands('mermaid').map((item) => item.id)).toEqual(['mermaid']);
    expect(filterSlashCommands('callout').map((item) => item.id)).toEqual([
      'callout-note',
      'callout-tip',
      'callout-warning',
    ]);
    expect(filterSlashCommands('图库').map((item) => item.id)).toEqual(['media-gallery']);
  });
});
