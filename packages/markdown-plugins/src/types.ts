export interface MarkdownViewerEffectContext {
  markdownBody: HTMLElement;
  file?: any;
}

export interface MarkdownBytemdPlugin {
  remark?: (processor: any) => any;
  rehype?: (processor: any) => any;
  viewerEffect?: (ctx: MarkdownViewerEffectContext) => void | (() => void);
  actions?: any[];
}
