import { LEFT, SIDE } from 'mind-elixir';
import { describe, expect, it } from 'vitest';
import {
  buildAdminMindElixirTheme,
  createDefaultMindElixirData,
  DEFAULT_ROOT_TOPIC,
  exportMindMapToMarkdown,
  parseMindMapContent,
  sanitizeExportFilename,
  serializeMindMapContent,
} from './mindElixirData';

describe('mindElixirData helpers', () => {
  it('creates default mind-elixir data with custom title or fallback topic', () => {
    const custom = createDefaultMindElixirData('System Architecture');
    expect(custom.direction).toBe(SIDE);
    expect(custom.nodeData.topic).toBe('System Architecture');
    expect(typeof custom.nodeData.id).toBe('string');
    expect(custom.nodeData.id.length).toBeGreaterThan(0);
    expect(custom.nodeData.children).toEqual([]);

    const fallback = createDefaultMindElixirData('   ');
    expect(fallback.nodeData.topic).toBe(DEFAULT_ROOT_TOPIC);
  });

  it('parses valid mind-elixir JSON strings and objects while stripping persisted themes', () => {
    const rawPayload = {
      nodeData: {
        id: 'root-1',
        topic: 'Engineering Roadmap',
        children: [{ id: 'child-1', topic: 'Phase 1', children: [] }],
      },
      direction: LEFT,
      theme: { name: 'OldDark', type: 'dark', palette: ['#000000'] },
      arrows: [{ id: 'a-1', label: 'depends', from: 'root-1', to: 'child-1', delta1: { x: 0, y: 0 }, delta2: { x: 0, y: 0 } }],
    };

    const fromString = parseMindMapContent(JSON.stringify(rawPayload), 'Fallback');
    expect(fromString.wasReset).toBe(false);
    expect(fromString.data.nodeData.topic).toBe('Engineering Roadmap');
    expect(fromString.data.direction).toBe(LEFT);
    expect(fromString.data.arrows).toHaveLength(1);
    expect(fromString.data.theme).toBeUndefined();

    const fromObject = parseMindMapContent(rawPayload, 'Fallback');
    expect(fromObject.wasReset).toBe(false);
    expect(fromObject.data.nodeData.id).toBe('root-1');
  });

  it('resets legacy simple-mind-map payloads and malformed JSON cleanly', () => {
    const legacyPayload = JSON.stringify({
      root: {
        data: { text: 'Legacy Root' },
        children: [],
      },
      layout: 'logicalStructure',
      theme: { template: 'avocado', config: {} },
    });

    const resetLegacy = parseMindMapContent(legacyPayload, 'Migrated Title');
    expect(resetLegacy.wasReset).toBe(true);
    expect(resetLegacy.data.nodeData.topic).toBe('Migrated Title');
    expect(resetLegacy.data.direction).toBe(SIDE);

    const resetMalformed = parseMindMapContent('{invalid json', 'Broken Title');
    expect(resetMalformed.wasReset).toBe(true);
    expect(resetMalformed.data.nodeData.topic).toBe('Broken Title');

    const emptyPayload = parseMindMapContent('', 'Blank Title');
    expect(emptyPayload.wasReset).toBe(false);
    expect(emptyPayload.data.nodeData.topic).toBe('Blank Title');

    const nullPayload = parseMindMapContent(null, 'Null Title');
    expect(nullPayload.wasReset).toBe(false);
    expect(nullPayload.data.nodeData.topic).toBe('Null Title');
  });

  it('serializes mind-elixir data without theme and safely drops circular parent links', () => {
    const root: any = {
      id: 'root',
      topic: 'Main',
      children: [],
    };
    const child: any = {
      id: 'child',
      topic: 'Child',
      parent: root,
      children: [],
    };
    root.children.push(child);

    const json = serializeMindMapContent({
      nodeData: root,
      direction: SIDE,
      theme: buildAdminMindElixirTheme(true),
      summaries: [{ id: 's-1', label: 'Group', parent: 'root', start: 0, end: 0 }],
    });

    const reparsed = JSON.parse(json);
    expect(reparsed.theme).toBeUndefined();
    expect(reparsed.direction).toBe(SIDE);
    expect(reparsed.summaries).toHaveLength(1);
    expect(reparsed.nodeData.children[0].parent).toBeUndefined();
  });

  it('builds distinct light and dark themes with valid CSS color variables', () => {
    const light = buildAdminMindElixirTheme(false);
    const dark = buildAdminMindElixirTheme(true);

    expect(light.type).toBe('light');
    expect(dark.type).toBe('dark');
    expect(light.cssVar?.['--bgcolor']).toMatch(/^#/);
    expect(dark.cssVar?.['--bgcolor']).toMatch(/^#/);
    expect(light.cssVar?.['--bgcolor']).not.toBe(dark.cssVar?.['--bgcolor']);
  });

  it('exports nested mind map nodes to clean Markdown with single-line topics', () => {
    const markdown = exportMindMapToMarkdown({
      nodeData: {
        id: 'root',
        topic: 'Knowledge\nBase',
        children: [
          {
            id: 'c1',
            topic: 'Backend\tAPI',
            children: [
              {
                id: 'c1-1',
                topic: 'Auth & Tokens',
                children: [
                  {
                    id: 'c1-1-1',
                    topic: 'JWT Expiry',
                    children: [],
                  },
                ],
              },
            ],
          },
          {
            id: 'c2',
            topic: 'Frontend UI',
            children: [],
          },
        ],
      },
      direction: SIDE,
    });

    expect(markdown).toBe(
      [
        '# Knowledge Base',
        '',
        '## Backend API',
        '- Auth & Tokens',
        '  - JWT Expiry',
        '',
        '## Frontend UI',
        '',
      ].join('\n'),
    );
  });

  it('sanitizes filenames across invalid path characters and empty inputs', () => {
    expect(sanitizeExportFilename('My / Map: v1?*', 'md')).toBe('My - Map- v1--.md');
    expect(sanitizeExportFilename('   ', '.json')).toBe('mindmap.json');
  });
});
