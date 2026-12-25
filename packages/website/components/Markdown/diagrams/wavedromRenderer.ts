import {
  renderWaveDromDiagram,
  type DiagramRenderOptions,
} from '@vanblog/markdown-plugins/diagrams';

let wavedromModule: any = null;

async function loadWaveDrom() {
  if (!wavedromModule) {
    wavedromModule = await import('wavedrom');
  }
  return wavedromModule;
}

export function renderWaveDrom(source: string, opts: DiagramRenderOptions): Promise<string> {
  return renderWaveDromDiagram(source, opts, {
    loadWaveDrom,
    loadDarkSkin: () => import('wavedrom/skins/dark.js'),
  });
}
