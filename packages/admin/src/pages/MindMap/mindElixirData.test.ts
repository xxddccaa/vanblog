import { DOWN, LEFT, SIDE } from 'mind-elixir';
import type MindElixir from 'mind-elixir';
import type { MindElixirData } from 'mind-elixir';
import { describe, expect, it, vi } from 'vitest';
import {
  applyImportedMindMapToInstance,
  applyThemeToMindElixirInstance,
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
      arrows: [
        {
          id: 'a-1',
          label: 'depends',
          from: 'root-1',
          to: 'child-1',
          delta1: { x: 0, y: 0 },
          delta2: { x: 0, y: 0 },
        },
      ],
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

  it('strips dangerouslySetInnerHTML and unsafe hyperlinks recursively across parse and serialize', () => {
    const malicious = {
      nodeData: {
        id: 'root-sec',
        topic: 'Safe Root',
        dangerouslySetInnerHTML: '<style>.ant-pro-sider{display:none!important}</style>',
        hyperLink: 'javascript:alert(1)',
        children: [
          {
            id: 'child-sec',
            topic: 'Safe Child',
            dangerouslySetInnerHTML: '<img src=x onerror=alert(1)>',
            hyperLink: 'https://example.com/docs',
            children: [],
          },
        ],
      },
      direction: SIDE,
    };

    const parsed = parseMindMapContent(JSON.stringify(malicious), 'Fallback');
    expect(parsed.wasReset).toBe(false);
    expect((parsed.data.nodeData as any).dangerouslySetInnerHTML).toBeUndefined();
    expect(parsed.data.nodeData.hyperLink).toBeUndefined();
    expect((parsed.data.nodeData.children?.[0] as any).dangerouslySetInnerHTML).toBeUndefined();
    expect(parsed.data.nodeData.children?.[0].hyperLink).toBe('https://example.com/docs');

    const serialized = serializeMindMapContent(malicious as any);
    expect(serialized).not.toContain('dangerouslySetInnerHTML');
    expect(serialized).not.toContain('<style>');
    expect(serialized).not.toContain('javascript:');
  });

  it('rejects and resets malformed optional node fields, arrows, summaries, and root options', () => {
    const invalidCases = [
      { nodeData: { id: 'r1', topic: 'Bad icons', icons: [1] }, direction: SIDE },
      { nodeData: { id: 'r1', topic: 'Bad tags', tags: [123] }, direction: SIDE },
      { nodeData: { id: 'r1', topic: 'Bad style', style: ['bad'] }, direction: SIDE },
      { nodeData: { id: 'r1', topic: 'Bad image', image: { url: 42, width: 10, height: 10 } }, direction: SIDE },
      { nodeData: { id: 'r1', topic: 'Bad direction', direction: 3 }, direction: SIDE },
      { nodeData: { id: 'r1', topic: 'Bad arrow null' }, arrows: [null], direction: SIDE },
      { nodeData: { id: 'r1', topic: 'Bad arrow missing fields' }, arrows: [{ id: 'a1' }], direction: SIDE },
      {
        nodeData: { id: 'r1', topic: 'Bad summary range' },
        summaries: [{ id: 's1', parent: 'r1', label: 'S', start: 2, end: 1 }],
        direction: SIDE,
      },
      { nodeData: { id: 'r1', topic: 'Bad root direction' }, direction: 99 },
      { nodeData: { id: 'r1', topic: 'Bad compact' }, direction: SIDE, compact: 'yes' },
    ];

    for (const payload of invalidCases) {
      const res = parseMindMapContent(JSON.stringify(payload), 'Recovered');
      expect(res.wasReset).toBe(true);
      expect(res.data.nodeData.topic).toBe('Recovered');
      expect(res.data.direction).toBe(SIDE);
    }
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

  it('applies imported direction and compact settings explicitly before refresh', () => {
    const callOrder: string[] = [];
    const fakeMind = {
      direction: SIDE,
      compact: false,
      changeTheme: vi.fn((_theme, shouldRefresh) => {
        callOrder.push(`changeTheme:${String(shouldRefresh)}:${String(fakeMind.compact)}`);
      }),
      refresh: vi.fn((data) => {
        callOrder.push(`refresh:${data.direction}:${String(data.compact)}:${String(fakeMind.direction)}`);
      }),
      clearHistory: vi.fn(() => {
        callOrder.push('clearHistory');
      }),
      toCenter: vi.fn(() => {
        callOrder.push('toCenter');
      }),
    } as unknown as MindElixir;

    const imported: MindElixirData = {
      nodeData: { id: 'r1', topic: 'Imported', children: [] },
      direction: DOWN,
      compact: true,
    };
    const nextDir = applyImportedMindMapToInstance(
      fakeMind,
      imported,
      buildAdminMindElixirTheme(false),
    );

    expect(nextDir).toBe(DOWN);
    expect(fakeMind.direction).toBe(DOWN);
    expect(fakeMind.compact).toBe(true);
    expect(callOrder).toEqual([
      'changeTheme:false:true',
      'refresh:3:true:3',
      'clearHistory',
      'toCenter',
    ]);
  });

  it('re-renders summaries on theme toggle while preserving active summary selection', () => {
    const matchedSummaryGroup = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    matchedSummaryGroup.id = 's-sum-1';
    const nodesContainer = document.createElement('div');
    nodesContainer.appendChild(matchedSummaryGroup);

    const fakeMind = {
      nodes: nodesContainer,
      summaries: [{ id: 'sum-1', parent: 'root', start: 0, end: 0, label: 'Group Summary' }],
      currentSummary: { summaryObj: { id: 'sum-1' } },
      changeTheme: vi.fn(),
      renderSummary: vi.fn(),
      selectSummary: vi.fn(),
    } as unknown as MindElixir;

    const darkTheme = buildAdminMindElixirTheme(true);
    applyThemeToMindElixirInstance(fakeMind, darkTheme);

    expect(fakeMind.changeTheme).toHaveBeenCalledWith(darkTheme, false);
    expect(fakeMind.renderSummary).toHaveBeenCalledTimes(1);
    expect(fakeMind.selectSummary).toHaveBeenCalledWith(matchedSummaryGroup);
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
