// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { getMermaidConfig, setMermaidSvg } from '@vanblog/markdown-plugins/mermaid-theme';

function renderSvg(markup: string) {
  const container = document.createElement('div');
  setMermaidSvg(container, markup, 'dark', getMermaidConfig('dark'));
  return container.querySelector('svg')!;
}

describe('Mermaid SVG presentation', () => {
  it('keeps the laid-out size and resolves theme and author styles for standalone export', () => {
    const svg = renderSvg(`
      <svg id="state-chart" class="statediagram" width="100%" viewBox="-10 0 120 200"
        xmlns="http://www.w3.org/2000/svg" style="max-width:120px">
        <style>
          #state-chart { font-size: 16px; }
          #state-chart .node { fill: #243040; stroke: #b8c4d0; }
          #state-chart .label { fill: #f8fafc; text-anchor: middle; font-size: 14px; }
          #state-chart .edge { fill: none; stroke: #b8c4d0; stroke-dasharray: 3, 2; }
        </style>
        <rect class="node" x="0" y="0" width="80" height="20" style="fill:#166534" />
        <text class="label" x="40" y="10">Ready</text>
        <path class="edge" d="M40,20 L40,50" />
      </svg>
    `);

    expect(svg.getAttribute('width')).toBe('120');
    expect(svg.getAttribute('height')).toBe('200');
    expect(svg.querySelector('style')).toBeNull();
    const node = svg.querySelector<SVGRectElement>('.node')!;
    const label = svg.querySelector<SVGTextElement>('.label')!;
    expect(node.style.fill).toBe('rgb(22, 101, 52)');
    expect(node.style.stroke).toBe('rgb(184, 196, 208)');
    expect(label.style.textAnchor).toBe('middle');
    expect(label.style.fontSize).toBe('14px');
    expect(label.style.fill).toBe('rgb(248, 250, 252)');
    const edge = svg.querySelector<SVGPathElement>('.edge')!;
    expect(['none', 'rgba(0, 0, 0, 0)']).toContain(edge.style.fill);
    expect(edge.style.strokeDasharray).toMatch(/^3,? 2$/);
  });

  it('keeps a light custom cluster readable in dark mode', () => {
    const svg = renderSvg(`
      <svg id="cluster-chart" class="flowchart" viewBox="0 0 120 30">
        <style>#cluster-chart .cluster-label text { fill: #f8fafc; }</style>
        <g class="cluster">
          <rect width="120" height="30" style="fill:#f1f5f9" />
          <g class="cluster-label"><text y="14">Cache</text></g>
        </g>
      </svg>
    `);

    expect(svg.querySelector('rect')?.style.fill).toBe('rgb(241, 245, 249)');
    expect(svg.querySelector('text')?.style.fill).toBe('rgb(15, 23, 42)');
  });

  it('repairs unreadable flowchart node text and preserves readable styled text runs', () => {
    const svg = renderSvg(`
      <svg id="node-chart" class="flowchart" viewBox="0 0 120 40">
        <style>
          #node-chart .label text { fill: #f8fafc; }
          #node-chart .emphasis { fill: #78350f; }
        </style>
        <g class="node">
          <polygon class="label-container" points="0,20 60,0 120,20 60,40"
            style="fill:#fef3c7" />
          <g class="label">
            <text>Retry <tspan style="fill:#fff">now</tspan><tspan class="emphasis">?</tspan></text>
          </g>
        </g>
      </svg>
    `);

    expect(svg.querySelector('polygon')?.style.fill).toBe('rgb(254, 243, 199)');
    expect(svg.querySelector('text')?.style.fill).toBe('rgb(15, 23, 42)');
    const [lowContrast, readable] = svg.querySelectorAll('tspan');
    expect(lowContrast.style.fill).toBe('rgb(15, 23, 42)');
    expect(readable.style.fill).toBe('rgb(120, 53, 15)');
  });

  it('gives edge labels a solid backing and repairs text that clashes with it', () => {
    const svg = renderSvg(`
      <svg id="edge-chart" class="flowchart" viewBox="0 0 120 30">
        <style>
          #edge-chart .edgeLabel rect { fill: rgba(15, 23, 42, 0.8); opacity: 0.5; }
          #edge-chart .edgeLabel text { fill: #78350f; }
        </style>
        <g class="edgeLabel"><g class="label"><g>
          <rect class="background" width="50" height="20" />
          <text>Continue</text>
        </g></g></g>
      </svg>
    `);

    expect(svg.querySelector('rect')?.style.opacity).toBe('1');
    expect(svg.querySelector('rect')?.style.fill).toBe('rgb(15, 23, 42)');
    expect(svg.querySelector('text')?.style.fill).toBe('rgb(248, 250, 252)');
  });

  it('repairs timeline event and Git branch labels against their own backgrounds', () => {
    const timeline = renderSvg(`
      <svg id="timeline-chart" viewBox="0 0 120 20">
        <style>#timeline-chart text { fill: #fff; }</style>
        <g class="timeline-node">
          <g><path class="node-bkg" d="M0 0 h120 v20 h-120 z" style="fill:#8686ff" /></g>
          <g><text><tspan>Milestone</tspan></text></g>
        </g>
      </svg>
    `);
    const git = renderSvg(`
      <svg id="git-chart" viewBox="0 0 120 20">
        <style>#git-chart .branchLabel { fill: #d3d3d3; }</style>
        <g>
          <rect class="branchLabelBkg" width="120" height="20" style="fill:#85549f" />
          <g class="branchLabel"><g><text><tspan>preview</tspan></text></g></g>
        </g>
      </svg>
    `);

    expect(timeline.querySelector('text')?.style.fill).toBe('rgb(15, 23, 42)');
    expect(git.querySelector('text')?.style.fill).toBe('rgb(248, 250, 252)');
  });

  it('keeps Sankey labels above ribbons with a contrasting text outline', () => {
    const svg = renderSvg(`
      <svg id="sankey-chart" aria-roledescription="sankey" viewBox="0 0 120 40">
        <style>#sankey-chart { fill: #ccc; }</style>
        <g class="node-labels"><text x="20" y="20">Requests</text></g>
        <g class="links"><path d="M0 20 h120" style="stroke:#bd8545;stroke-width:15px" /></g>
      </svg>
    `);

    expect(svg.lastElementChild?.classList.contains('node-labels')).toBe(true);
    expect(svg.querySelector('text')?.style.stroke).toBe('rgb(15, 23, 42)');
    expect(svg.querySelector('text')?.style.paintOrder).toBe('stroke');
  });

  it('centers native SVG text only in circular mindmap nodes', () => {
    const svg = renderSvg(`
      <svg id="mindmap-chart" viewBox="0 0 120 30">
        <style>#mindmap-chart .label text { fill: #f8fafc; }</style>
        <g class="mindmap-node">
          <circle class="label-container" r="10" />
          <g class="label"><text>Root</text></g>
        </g>
        <g class="mindmap-node">
          <rect width="24" height="12" />
          <g class="label"><text>Leaf</text></g>
        </g>
      </svg>
    `);

    const [root, leaf] = svg.querySelectorAll('text');
    expect(root.style.textAnchor).toBe('middle');
    expect(leaf.style.textAnchor).toBe('');
  });

  it('retains local paint references and strips styles outside the SVG presentation allowlist', () => {
    const svg = renderSvg(`
      <svg id="gradient-chart" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 90 30">
        <style>
          @import url(https://example.invalid/theme.css);
          body { opacity: 0; }
          #gradient-chart .node { fill: url(#gradient); stroke: #166534; }
        </style>
        <defs><linearGradient id="gradient"><stop offset="0" stop-color="red" /></linearGradient></defs>
        <rect class="node" width="90" height="30" onclick="void(0)"
          style="filter:url(https://example.invalid/filter.svg);position:fixed;background-image:url(https://example.invalid/bg.png)" />
        <foreignObject width="20" height="10"><div>Missing HTML label</div></foreignObject>
      </svg>
    `);

    const node = svg.querySelector<SVGRectElement>('.node')!;
    expect(node.style.fill).toMatch(/^url\(["']?#gradient["']?\)$/);
    expect(node.style.stroke).toBe('rgb(22, 101, 52)');
    expect(svg.querySelector('style, foreignObject, [onclick]')).toBeNull();
    expect(svg.outerHTML).not.toMatch(/example\.invalid|position:\s*fixed/);
    expect(document.getElementById('gradient-chart')).toBeNull();
    expect(getComputedStyle(document.body).opacity).not.toBe('0');
  });
});
