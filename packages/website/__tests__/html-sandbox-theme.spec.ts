// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  SandboxDarkAdaptMode,
  SandboxThemeMode,
  SandboxThemeTokens,
  injectSandboxPrelude,
} from '../utils/htmlSandbox';

async function waitForAssertion(fn: () => void, timeoutMs = 1500) {
  const deadline = Date.now() + timeoutMs;
  let lastError: unknown;
  while (Date.now() < deadline) {
    try {
      fn();
      return;
    } catch (error) {
      lastError = error;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  }
  throw lastError;
}

function resetDocument(html: string) {
  const parser = new DOMParser();
  const parsed = parser.parseFromString(html, 'text/html');
  for (const el of [document.documentElement, document.body]) {
    for (const attr of Array.from(el.attributes)) {
      el.removeAttribute(attr.name);
    }
  }
  for (const attr of Array.from(parsed.documentElement.attributes)) {
    document.documentElement.setAttribute(attr.name, attr.value);
  }
  for (const attr of Array.from(parsed.body.attributes)) {
    document.body.setAttribute(attr.name, attr.value);
  }
  document.head.innerHTML = '';
  document.body.innerHTML = '';
  for (const node of Array.from(parsed.head.childNodes)) {
    document.head.appendChild(document.importNode(node, true));
  }
  for (const node of Array.from(parsed.body.childNodes)) {
    document.body.appendChild(document.importNode(node, true));
  }
}

interface RectMockRecord {
  el: Element;
  hadOwn: boolean;
  descriptor?: PropertyDescriptor;
}

function mockRect(el: Element, width: number, height: number, records: RectMockRecord[]) {
  const hadOwn = Object.prototype.hasOwnProperty.call(el, 'getBoundingClientRect');
  const descriptor = hadOwn ? Object.getOwnPropertyDescriptor(el, 'getBoundingClientRect') : undefined;
  records.push({ el, hadOwn, descriptor });
  Object.defineProperty(el, 'getBoundingClientRect', {
    configurable: true,
    value: () => ({
      width,
      height,
      top: 0,
      left: 0,
      right: width,
      bottom: height,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    }),
  });
}

function restoreRects(records: RectMockRecord[]) {
  for (const rec of records.reverse()) {
    if (rec.hadOwn && rec.descriptor) {
      Object.defineProperty(rec.el, 'getBoundingClientRect', rec.descriptor);
    } else {
      delete (rec.el as any).getBoundingClientRect;
    }
  }
  records.length = 0;
}

function mountPreludeScript(
  html: string,
  theme: SandboxThemeMode,
  options?: {
    darkAdapt?: SandboxDarkAdaptMode;
    tokens?: SandboxThemeTokens;
    beforeRun?: (rects: RectMockRecord[]) => void;
    deferBody?: boolean;
  },
) {
  const token = '0123456789abcdef';
  const prepared = injectSandboxPrelude(html, theme, token, false, options);
  const scriptMatch = prepared.match(/<script>([\s\S]*?)<\/script>/);
  if (!scriptMatch) {
    throw new Error('Expected injected prelude script');
  }

  const rects: RectMockRecord[] = [];
  resetDocument(html);
  options?.beforeRun?.(rects);

  const origParent = window.parent;
  const parentMessages: any[] = [];
  Object.defineProperty(window, 'parent', {
    configurable: true,
    value: {
      postMessage: (data: any) => {
        parentMessages.push(data);
      },
    },
  });

  const addedListeners: Array<{
    type: string;
    fn: EventListenerOrEventListenerObject;
    opts?: any;
  }> = [];
  const origAddEventListener = window.addEventListener.bind(window);
  const addSpy = vi.spyOn(window, 'addEventListener').mockImplementation((type, fn, opts) => {
    addedListeners.push({ type, fn, opts });
    return origAddEventListener(type, fn, opts);
  });

  const observers: MutationObserver[] = [];
  const OrigMutationObserver = window.MutationObserver;
  class TrackedMutationObserver extends OrigMutationObserver {
    constructor(callback: MutationCallback) {
      super(callback);
      observers.push(this);
    }
  }
  window.MutationObserver = TrackedMutationObserver as typeof MutationObserver;

  const timerIds = new Set<number>();
  const origSetTimeout = window.setTimeout.bind(window);
  const origClearTimeout = window.clearTimeout.bind(window);
  const setTimeoutSpy = vi.spyOn(window, 'setTimeout').mockImplementation(((fn: any, ms?: any, ...args: any[]) => {
    const id = origSetTimeout(() => {
      timerIds.delete(id as unknown as number);
      fn(...args);
    }, ms);
    timerIds.add(id as unknown as number);
    return id;
  }) as typeof window.setTimeout);
  const clearTimeoutSpy = vi.spyOn(window, 'clearTimeout').mockImplementation(((id: any) => {
    timerIds.delete(id as number);
    return origClearTimeout(id);
  }) as typeof window.clearTimeout);

  let savedBody: HTMLBodyElement | null = null;
  if (options?.deferBody) {
    savedBody = document.body as HTMLBodyElement;
    document.documentElement.removeChild(savedBody);
  }

  const runner = new Function(scriptMatch[1]);
  runner();

  if (savedBody) {
    document.documentElement.appendChild(savedBody);
  }
  document.dispatchEvent(new Event('DOMContentLoaded'));
  window.dispatchEvent(new Event('load'));

  return {
    token,
    parentMessages,
    restoreParent: () => {
      for (const obs of observers) {
        obs.disconnect();
      }
      for (const id of Array.from(timerIds)) {
        origClearTimeout(id);
      }
      timerIds.clear();
      setTimeoutSpy.mockRestore();
      clearTimeoutSpy.mockRestore();
      window.MutationObserver = OrigMutationObserver;
      addSpy.mockRestore();
      for (const item of addedListeners) {
        window.removeEventListener(item.type, item.fn, item.opts);
      }
      restoreRects(rects);
      Object.defineProperty(window, 'parent', { configurable: true, value: origParent });
    },
  };
}

describe('HTML sandbox prelude dark theme injection runtime', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    document.head.innerHTML = '';
    document.body.innerHTML = '';
    for (const attr of Array.from(document.documentElement.attributes)) {
      document.documentElement.removeAttribute(attr.name);
    }
    for (const attr of Array.from(document.body.attributes)) {
      document.body.removeAttribute(attr.name);
    }
  });

  it('applies layered root-only base dark CSS and rejects malformed or mixed-unit colors', () => {
    const mounted = mountPreludeScript('<div><h1>Title</h1><p>Body</p></div>', 'dark', {
      darkAdapt: 'auto',
      tokens: {
        bg: '#101828',
        surface: 'rgb(100%, 0, 0)',
        ink: 'red;}</style><script>alert(1)</script>',
        border: 'rgba(148, 163, 184, 0.3)',
      },
    });
    try {
      expect(document.documentElement.dataset.theme).toBe('dark');
      expect(document.documentElement.dataset.vbDarkAdapt).toBeUndefined();
      expect(document.documentElement.style.getPropertyValue('--vb-bg')).toBe('#101828');
      expect(document.documentElement.style.getPropertyValue('--vb-surface')).toBe('#111827');
      expect(document.documentElement.style.getPropertyValue('--vb-ink')).toBe('#e2e8f0');
      expect(document.documentElement.style.getPropertyValue('--vb-border')).toBe(
        'rgba(148, 163, 184, 0.3)',
      );
      const baseStyle = document.getElementById('vb-sandbox-base-theme') as HTMLStyleElement;
      expect(baseStyle.textContent).toContain('@layer vb-sandbox-base');
      expect(baseStyle.textContent).toContain('background-color:var(--vb-bg)');
      expect(baseStyle.textContent).not.toContain(') body)');
      expect(document.head.firstChild).toBe(baseStyle);
    } finally {
      mounted.restoreParent();
    }
  });

  it('omits root background rule when author body already supplies an opaque background', () => {
    const mounted = mountPreludeScript(
      '<!doctype html><html><head><style>html[data-theme="dark"] body{background:#0f172a;color:#f8fafc;}body{background:#0f172a;}</style></head><body><p>Short</p></body></html>',
      'dark',
      { darkAdapt: 'auto' },
    );
    try {
      expect(document.documentElement.dataset.vbDarkAdapt).toBeUndefined();
      const baseStyle = document.getElementById('vb-sandbox-base-theme') as HTMLStyleElement;
      expect(baseStyle.textContent).toContain('color:var(--vb-ink)');
      expect(baseStyle.textContent).not.toContain('background-color:var(--vb-bg)');
    } finally {
      mounted.restoreParent();
    }
  });

  it('detects short 58px white cards, zero-height fixed wrappers, placeholders, and transparent parents', () => {
    const mountedShort = mountPreludeScript(
      '<!doctype html><html><head></head><body><div id="short" style="background:rgb(248, 250, 252);padding:20px;">Card</div></body></html>',
      'dark',
      {
        darkAdapt: 'auto',
        beforeRun: (rects) => {
          mockRect(document.documentElement, 640, 200, rects);
          mockRect(document.body, 640, 200, rects);
          mockRect(document.getElementById('short')!, 584, 58, rects);
        },
      },
    );
    try {
      expect(document.documentElement.dataset.vbDarkAdapt).toBe('invert');
    } finally {
      mountedShort.restoreParent();
    }

    const mountedFixed = mountPreludeScript(
      '<!doctype html><html><head></head><body><div id="app"><main id="overlay" style="position:fixed;inset:0;background:#ffffff">Panel</main></div></body></html>',
      'dark',
      {
        darkAdapt: 'auto',
        beforeRun: (rects) => {
          mockRect(document.documentElement, 640, 400, rects);
          mockRect(document.body, 640, 400, rects);
          // Out-of-flow fixed child collapses wrapper height to 0.
          mockRect(document.getElementById('app')!, 640, 0, rects);
          mockRect(document.getElementById('overlay')!, 640, 400, rects);
        },
      },
    );
    try {
      expect(document.documentElement.dataset.vbDarkAdapt).toBe('invert');
    } finally {
      mountedFixed.restoreParent();
    }

    const mountedWrapped = mountPreludeScript(
      '<!doctype html><html><head></head><body><div id="ph"></div><div id="wrap"><header id="hdr"></header><main id="main" style="background:#ffffff">Content</main></div></body></html>',
      'dark',
      {
        darkAdapt: 'auto',
        beforeRun: (rects) => {
          mockRect(document.documentElement, 640, 400, rects);
          mockRect(document.body, 640, 400, rects);
          mockRect(document.getElementById('ph')!, 0, 0, rects);
          mockRect(document.getElementById('wrap')!, 640, 400, rects);
          mockRect(document.getElementById('hdr')!, 640, 48, rects);
          mockRect(document.getElementById('main')!, 640, 320, rects);
        },
      },
    );
    try {
      expect(document.documentElement.dataset.vbDarkAdapt).toBe('invert');
    } finally {
      mountedWrapped.restoreParent();
    }
  });

  it('lets viewport-covering body background take precedence over html background and rechecks on resize', async () => {
    const mountedDarkBody = mountPreludeScript(
      '<!doctype html><html><head><style>html{background:#ffffff;}body{margin:0;min-height:100vh;background:#111111;color:#eeeeee;}</style></head><body><p>Dark</p></body></html>',
      'dark',
      {
        darkAdapt: 'auto',
        beforeRun: (rects) => {
          mockRect(document.documentElement, window.innerWidth || 800, window.innerHeight || 600, rects);
          mockRect(document.body, window.innerWidth || 800, window.innerHeight || 600, rects);
        },
      },
    );
    try {
      expect(document.documentElement.dataset.vbDarkAdapt).toBeUndefined();
      // Simulate responsive switch to white background on resize.
      document.body.style.background = '#ffffff';
      window.dispatchEvent(new Event('resize'));
      await waitForAssertion(() => {
        expect(document.documentElement.dataset.vbDarkAdapt).toBe('invert');
      });
    } finally {
      mountedDarkBody.restoreParent();
    }

    const mountedLightBody = mountPreludeScript(
      '<!doctype html><html><head><style>html{background:#111111;}body{margin:0;min-height:100vh;background:#ffffff;color:#111111;}</style></head><body><p>Light</p></body></html>',
      'dark',
      {
        darkAdapt: 'auto',
        beforeRun: (rects) => {
          mockRect(document.documentElement, window.innerWidth || 800, window.innerHeight || 600, rects);
          mockRect(document.body, window.innerWidth || 800, window.innerHeight || 600, rects);
        },
      },
    );
    try {
      expect(document.documentElement.dataset.vbDarkAdapt).toBe('invert');
    } finally {
      mountedLightBody.restoreParent();
    }
  });

  it('skips compound and functional dark selectors while ignoring unrelated .dark-card', () => {
    for (const css of [
      'body{background:#fff;}html[data-theme="dark"] body{background:#0f172a;}',
      'body{background:#fff;}html[data-theme=dark i] body{background:#0f172a;}',
      'body{background:#fff;}:where(html.dark) body{background:#0f172a;}',
      'body{background:#fff;}:is(html.dark) body{background:#0f172a;}',
      'body{background:#fff;}html.foo.dark body{background:#0f172a;}',
      'body{background:#fff;}@media (prefers-color-scheme: dark){body{background:#111;}}',
    ]) {
      const mounted = mountPreludeScript(
        `<!doctype html><html><head><style>${css}</style></head><body><p>Themed</p></body></html>`,
        'dark',
        { darkAdapt: 'auto' },
      );
      try {
        expect(document.documentElement.dataset.vbDarkAdapt).toBeUndefined();
      } finally {
        mounted.restoreParent();
      }
    }

    const mountedCardClass = mountPreludeScript(
      '<!doctype html><html><head><style>.dark-card{color:#fff;}body{background:#ffffff;}</style></head><body><p>Light</p></body></html>',
      'dark',
      { darkAdapt: 'auto' },
    );
    try {
      expect(document.documentElement.dataset.vbDarkAdapt).toBe('invert');
    } finally {
      mountedCardClass.restoreParent();
    }
  });

  it('attaches observer to late body, handles style characterData edits, avoids theme feedback loop, and cleans up completely', async () => {
    const mountedLate = mountPreludeScript(
      '<!doctype html><html><head><style id="author"></style></head><body><p>Async</p></body></html>',
      'dark',
      { darkAdapt: 'auto', deferBody: true },
    );
    try {
      expect(document.documentElement.dataset.vbDarkAdapt).toBeUndefined();
      const authorStyle = document.getElementById('author') as HTMLStyleElement;
      authorStyle.appendChild(document.createTextNode('main{background:#ffffff;color:#111;}'));
      await new Promise((r) => setTimeout(r, 300));
      const bodyStyle = document.createElement('style');
      bodyStyle.textContent = 'main{background:#0f172a;color:#fff;}';
      const main = document.createElement('main');
      main.textContent = 'Late white panel';
      document.body.appendChild(bodyStyle);
      document.body.appendChild(main);
      await waitForAssertion(() => {
        expect(document.documentElement.dataset.vbDarkAdapt).toBeUndefined();
      });
      // Let the childList recheck settle so only characterData can trigger the next recheck.
      await new Promise((r) => setTimeout(r, 260));
      (bodyStyle.firstChild as Text).data = 'main{background:#ffffff;color:#111;}';
      await waitForAssertion(() => {
        expect(document.documentElement.dataset.vbDarkAdapt).toBe('invert');
      });
    } finally {
      mountedLate.restoreParent();
    }

    // Direct injectSandboxPrelude with deferBody must still correct off/base without a follow-up theme message.
    const mountedOffDefer = mountPreludeScript(
      '<!doctype html><html><head><style>body{background:#ffffff;}</style></head><body><p>White</p></body></html>',
      'dark',
      { darkAdapt: 'off', deferBody: true },
    );
    try {
      expect(document.documentElement.style.colorScheme).toBe('light');
      expect(document.documentElement.dataset.theme).toBe('dark');
    } finally {
      mountedOffDefer.restoreParent();
    }

    const mountedBaseDefer = mountPreludeScript(
      '<!doctype html><html><head><style>body{background:#112233;}</style></head><body><p>Dark</p></body></html>',
      'dark',
      { darkAdapt: 'base', deferBody: true },
    );
    try {
      const baseStyle = document.getElementById('vb-sandbox-base-theme') as HTMLStyleElement;
      expect(baseStyle.textContent).not.toContain('background-color:var(--vb-bg)');
    } finally {
      mountedBaseDefer.restoreParent();
    }

    // Confirm teardown leaves no lingering observers or timers mutating the document.
    document.head.innerHTML = '';
    document.body.innerHTML = '';
    document.documentElement.removeAttribute('data-theme');
    document.documentElement.removeAttribute('data-vb-dark-adapt');
    await new Promise((r) => setTimeout(r, 350));
    expect(document.documentElement.dataset.theme).toBeUndefined();
    expect(document.getElementById('vb-sandbox-base-theme')).toBeNull();
    expect(document.getElementById('vb-sandbox-dark-adapt')).toBeNull();

    // Author observing data-theme must not trigger a feedback loop of adapt-state messages.
    const mountedLoop = mountPreludeScript(
      '<!doctype html><html><head></head><body><p>Loop check</p></body></html>',
      'dark',
      { darkAdapt: 'auto' },
    );
    const authorObs = new MutationObserver(() => {
      document.body.classList.toggle('synced');
    });
    authorObs.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    const channel = new MessageChannel();
    const received: any[] = [];
    channel.port1.onmessage = (ev: MessageEvent) => received.push(ev.data);
    try {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: { type: 'vb-sandbox-live-init', token: mountedLoop.token },
          source: window.parent as any,
          ports: [channel.port2],
        }),
      );
      await new Promise((r) => setTimeout(r, 450));
      expect(received.filter((m) => m.type === 'vb-sandbox-adapt-state')).toHaveLength(1);
    } finally {
      authorObs.disconnect();
      channel.port1.close();
      channel.port2.close();
      mountedLoop.restoreParent();
    }
  });

  it('restores color-scheme: light in darkAdapt=off for light docs without author color', async () => {
    const mounted = mountPreludeScript(
      '<!doctype html><html><head><style>body{background:#ffffff;}</style></head><body><p>No explicit color</p></body></html>',
      'dark',
      { darkAdapt: 'auto' },
    );
    const channel = new MessageChannel();
    const received: any[] = [];
    channel.port1.onmessage = (ev: MessageEvent) => received.push(ev.data);

    try {
      expect(document.documentElement.dataset.vbDarkAdapt).toBe('invert');

      window.dispatchEvent(
        new MessageEvent('message', {
          data: { type: 'vb-sandbox-live-init', token: mounted.token },
          source: window.parent as any,
          ports: [channel.port2],
        }),
      );

      await waitForAssertion(() => {
        expect(
          received.some(
            (m) =>
              m.type === 'vb-sandbox-adapt-state' &&
              m.effectiveAdapt === 'invert' &&
              m.autoDetected === true,
          ),
        ).toBe(true);
      });

      channel.port1.postMessage({ type: 'vb-sandbox-theme', theme: 'dark', darkAdapt: 'off' });
      await waitForAssertion(() => {
        expect(document.documentElement.dataset.vbDarkAdapt).toBeUndefined();
        expect(document.documentElement.style.colorScheme).toBe('light');
        expect(document.documentElement.dataset.theme).toBe('dark');
      });

      channel.port1.postMessage({ type: 'vb-sandbox-theme', theme: 'dark', darkAdapt: 'invert' });
      await waitForAssertion(() => {
        expect(document.documentElement.dataset.vbDarkAdapt).toBe('invert');
        expect(document.documentElement.style.colorScheme).toBe('dark');
      });

      channel.port1.postMessage({ type: 'vb-sandbox-theme', theme: 'dark', darkAdapt: 'auto' });
      await waitForAssertion(() => {
        expect(document.documentElement.dataset.vbDarkAdapt).toBe('invert');
      });
    } finally {
      channel.port1.close();
      channel.port2.close();
      mounted.restoreParent();
    }
  });
});
