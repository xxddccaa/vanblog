import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';

import * as esmPlugins from '../dist/esm/index.js';
import * as esmSandbox from '../dist/esm/htmlSandbox.js';
import { compileAdminStyleConfig, compileStyleConfig, STYLE_PRESETS } from '@vanblog/style-engine';

const require = createRequire(import.meta.url);
const cjsPlugins = require('../dist/cjs/index.js');
const cjsSandbox = require('../dist/cjs/htmlSandbox.js');

// Resolve workspace test harness packages without adding offline-uncached devDependencies to this library.
const adminRequire = createRequire(new URL('../../admin/package.json', import.meta.url));
const { JSDOM } = adminRequire('jsdom');
const { getProcessor } = adminRequire('bytemd');

const websiteRequire = createRequire(new URL('../../website/package.json', import.meta.url));
const remarkDirectiveModule = await import(
  new URL(
    '../../website/node_modules/remark-directive/index.js',
    import.meta.url,
  ).href
);
const remarkDirective = remarkDirectiveModule.default;
const gfmMod = websiteRequire('@bytemd/plugin-gfm');
const gfm = gfmMod.default ?? gfmMod;
const mathMod = websiteRequire('@bytemd/plugin-math-ssr');
const math = mathMod.default ?? mathMod;

function withDom(html, fn) {
  const dom = new JSDOM(`<!doctype html><html><body>${html}</body></html>`, {
    url: 'http://localhost:3000/',
  });
  const previous = {
    window: globalThis.window,
    document: globalThis.document,
    HTMLElement: globalThis.HTMLElement,
    Element: globalThis.Element,
    Node: globalThis.Node,
    KeyboardEvent: globalThis.KeyboardEvent,
    MessageEvent: globalThis.MessageEvent,
    Event: globalThis.Event,
    DOMParser: globalThis.DOMParser,
    XMLSerializer: globalThis.XMLSerializer,
    CSSRule: globalThis.CSSRule,
    MutationObserver: globalThis.MutationObserver,
  };

  Object.assign(globalThis, {
    window: dom.window,
    document: dom.window.document,
    HTMLElement: dom.window.HTMLElement,
    Element: dom.window.Element,
    Node: dom.window.Node,
    KeyboardEvent: dom.window.KeyboardEvent,
    MessageEvent: dom.window.MessageEvent,
    Event: dom.window.Event,
    DOMParser: dom.window.DOMParser,
    XMLSerializer: dom.window.XMLSerializer,
    CSSRule: dom.window.CSSRule,
    MutationObserver: dom.window.MutationObserver,
  });

  const restore = () => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) {
        delete globalThis[key];
      } else {
        globalThis[key] = value;
      }
    }
    dom.window.close();
  };

  try {
    const result = fn(dom);
    if (result && typeof result.then === 'function') {
      return result.finally(restore);
    }
    restore();
    return result;
  } catch (error) {
    restore();
    throw error;
  }
}

test('exports identical core API surface across ESM and CJS entrypoints', () => {
  const expectedExports = [
    'bracketMathPlugin',
    'remarkBracketMath',
    'LinkTarget',
    'createCodeBlockPlugin',
    'enhanceCodeBlocks',
    'shouldCollapseCode',
    'customContainer',
    'enhanceCustomContainerTitles',
    'createHtmlPreviewPlugin',
    'enhanceHtmlPreviewBlocks',
    'parseHtmlPreviewMeta',
    'stripFencedCodeBlocks',
    'renderDiagramBlocks',
    'inlineWaveDromSkinPresentation',
    'extendedSyntaxPlugin',
    'getMermaidConfig',
    'normalizeMermaidThemeMode',
    'renderMermaidBlocks',
    'buildAdminMarkdownTokenCss',
    'resolveMarkdownThemeUrl',
    'resolveMarkdownThemeConfig',
    'getMarkdownThemeId',
    'configureMarkdownSanitizeSchema',
    'sanitizeDiagramSvg',
  ];

  for (const name of expectedExports) {
    assert.equal(typeof esmPlugins[name], 'function', `ESM export ${name} should be a function`);
    assert.equal(typeof cjsPlugins[name], 'function', `CJS export ${name} should be a function`);
  }
});

test('bracketMath renders block and inline LaTeX while protecting code and escaped brackets', () => {
  const processor = getProcessor({
    plugins: [
      math({ katexOptions: { strict: false, throwOnError: false } }),
      esmPlugins.bracketMathPlugin(),
    ],
    remarkRehype: { allowDangerousHtml: true },
    sanitize: esmPlugins.configureMarkdownSanitizeSchema,
  });

  const blockHtml = String(processor.processSync('\\[\nQ,\\quad R\n\\]'));
  assert.match(blockHtml, /math-display/);
  assert.doesNotMatch(blockHtml, /<p>\s*<div class="math math-display"/);

  const inlineHtml = String(processor.processSync('Before \\(a+b\\) after'));
  assert.match(inlineHtml, /math-inline/);
  assert.match(inlineHtml, /Before/);
  assert.match(inlineHtml, /after/);

  const blockquoteHtml = String(processor.processSync('> \\[\n> x + y\n> \\]'));
  assert.match(blockquoteHtml, /<blockquote>/);
  assert.match(blockquoteHtml, /<annotation encoding="application\/x-tex">x \+ y<\/annotation>/);

  const protectedHtml = String(
    processor.processSync('`\\(code\\)`\n\n\\\\[\nnot math\n\\\\]\n\n\\(a+\nb\\)'),
  );
  assert.doesNotMatch(protectedHtml, /katex/);
});

test('linkTarget sets target=_blank and rel=noopener noreferrer on links', () => {
  const html = String(
    getProcessor({
      plugins: [esmPlugins.LinkTarget()],
    }).processSync('[VanBlog](https://example.com)'),
  );

  assert.match(html, /target="_blank"/);
  assert.match(html, /rel="noopener noreferrer"/);
});

test('customContainer renders container directives, restores inline directives, and blocks XSS titles', () => {
  const html = String(
    getProcessor({
      plugins: [esmPlugins.customContainer({ remarkDirective })],
    }).processSync(
      ':::info{title="Notice"}\nBody text\n:::\n\n- **Model**:GPT handles `code` cleanly.',
    ),
  );

  assert.match(html, /class="custom-container info"/);
  assert.match(html, /class="custom-container-title info"/);
  assert.match(html, /Notice/);
  assert.match(html, /:GPT/);
  assert.doesNotMatch(html, /<div><\/div>/);

  const withActions = esmPlugins.customContainer({ remarkDirective, withActions: true });
  assert.equal(Array.isArray(withActions.actions), true);
  assert.equal(withActions.actions.length, 1);

  withDom(
    '<div class="custom-container info" type="<script>alert(1)</script><img src=x onerror=alert(2)>">Body</div>' +
      '<div class="custom-container toString" type="Safe">Body</div>',
    () => {
      esmPlugins.enhanceCustomContainerTitles(document.body, {
        info: '<svg viewBox="0 0 10 10"><script>alert(3)</script><circle cx="5" cy="5" r="4"/></svg>',
      });
      assert.equal(document.querySelector('script'), null);
      assert.equal(document.querySelector('img'), null);
      const titles = document.querySelectorAll('.custom-container-title');
      assert.equal(titles.length, 2);
      assert.ok(titles[0].querySelector('svg circle'));
      assert.equal(
        titles[0].querySelector('span')?.textContent,
        '<script>alert(1)</script><img src=x onerror=alert(2)>',
      );
      assert.equal(titles[1].querySelector('svg'), null);
      assert.equal(titles[1].querySelector('span')?.textContent, 'Safe');

      // Repeated calls must remain idempotent and not duplicate direct title headers.
      esmPlugins.enhanceCustomContainerTitles(document.body, {
        info: '<svg viewBox="0 0 10 10"><circle cx="5" cy="5" r="4"/></svg>',
      });
      assert.equal(document.querySelectorAll('.custom-container-title').length, 2);
    },
  );

  // Nested container with its own title must not suppress enhancing an untitled outer container.
  withDom(
    '<div class="custom-container info" type="Outer"><div class="custom-container tip" type="Inner"><p class="custom-container-title tip"><span>Inner</span></p><p>Nested</p></div></div>',
    () => {
      esmPlugins.enhanceCustomContainerTitles(document.body, {});
      esmPlugins.enhanceCustomContainerTitles(document.body, {});
      const outer = document.querySelector('.custom-container.info');
      const inner = document.querySelector('.custom-container.tip');
      assert.equal(
        Array.from(outer.children).filter((el) => el.classList.contains('custom-container-title'))
          .length,
        1,
      );
      assert.equal(
        Array.from(inner.children).filter((el) => el.classList.contains('custom-container-title'))
          .length,
        1,
      );
    },
  );
});

test('codeBlock emits semantic accessible buttons, supports legacy keydown fallback, and cleans up', () => {
  const longCode = Array.from({ length: 20 }, (_, i) => `echo ${i}`).join('\n');
  const html = String(
    getProcessor({
      plugins: [
        esmPlugins.createCodeBlockPlugin({
          maxLines: 15,
          defaultWrapEnabled: true,
          markInlineCode: true,
        }),
      ],
    }).processSync(`\`\`\`bash\n${longCode}\n\`\`\`\n\n\`\`\`mermaid\ngraph TD\nA-->B\n\`\`\`\n\nInline \`x\``),
  );

  assert.match(html, /<button type="button" class="code-copy-btn"/);
  assert.match(html, /<button type="button" class="code-wrap-btn code-wrap-enabled"/);
  assert.match(html, /<button type="button" class="code-toggle-btn"/);
  assert.match(html, /aria-pressed="true"/);
  assert.match(html, /aria-expanded="false"/);
  assert.match(html, /class="code-inline"/);
  assert.equal((html.match(/code-block-wrapper/g) || []).length, 1);

  withDom(html, () => {
    const copied = [];
    let successCount = 0;
    const cleanup = esmPlugins.enhanceCodeBlocks(document.body, 15, {
      copyText: (code) => copied.push(code),
      onCopySuccess: () => {
        successCount += 1;
      },
    });

    const copyBtn = document.querySelector('.code-copy-btn');
    const wrapBtn = document.querySelector('.code-wrap-btn');
    const toggleBtn = document.querySelector('.code-toggle-btn');

    assert.equal(copyBtn.tagName, 'BUTTON');
    assert.equal(wrapBtn.getAttribute('aria-pressed'), 'true');
    assert.equal(toggleBtn.getAttribute('aria-expanded'), 'false');

    wrapBtn.click();
    assert.equal(wrapBtn.getAttribute('aria-pressed'), 'false');
    toggleBtn.click();
    assert.equal(toggleBtn.getAttribute('aria-expanded'), 'true');
    copyBtn.click();
    assert.equal(copied.length, 1);
    assert.match(copied[0], /echo 0/);
    assert.equal(successCount, 1);

    cleanup();
    wrapBtn.click();
    assert.equal(wrapBtn.getAttribute('aria-pressed'), 'false');
  });

  withDom(
    `<div class="code-block-wrapper">
      <div class="header-right">
        <div class="code-copy-btn" role="button" tabindex="0"></div>
        <div class="code-wrap-btn code-wrap-enabled" role="button" tabindex="0"></div>
      </div>
      <div class="code-content-wrapper code-wrap-enabled"><pre><code>legacy code</code></pre></div>
    </div>`,
    () => {
      const copied = [];
      const cleanup = esmPlugins.enhanceCodeBlocks(document.body, 15, {
        copyText: (code) => copied.push(code),
      });
      const copyBtn = document.querySelector('.code-copy-btn');
      const wrapBtn = document.querySelector('.code-wrap-btn');

      wrapBtn.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      assert.equal(wrapBtn.getAttribute('aria-pressed'), 'false');
      wrapBtn.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
      assert.equal(wrapBtn.getAttribute('aria-pressed'), 'true');
      copyBtn.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      assert.deepEqual(copied, ['legacy code']);

      cleanup();
    },
  );
});

test('htmlPreview enforces VB-02 security boundary, parses metadata, and handles sandbox lifecycle', async () => {
  const parseMarkdown = (md) => getProcessor({}).parse(md);

  assert.deepEqual(esmPlugins.parseHtmlPreviewMeta('title="Demo" height=80 dark="INVERT"'), {
    title: 'Demo',
    height: 180,
    dark: 'invert',
  });
  assert.deepEqual(esmPlugins.parseHtmlPreviewMeta('title="Fish &amp; Chips" height=5000'), {
    title: 'Fish & Chips',
    height: 2400,
  });
  assert.deepEqual(esmPlugins.parseHtmlPreviewMeta('title="Unclosed" dark="off'), {
    title: 'Unclosed',
  });

  const schema = esmPlugins.configureMarkdownSanitizeSchema({
    tagNames: ['pre', 'code'],
    protocols: { src: [] },
    attributes: { '*': [] },
  });
  assert.equal(schema.attributes.code, undefined);

  const markdown = [
    '<pre><code class="language-html-preview" data-vb-html-preview="true" data-vb-html-title="Forged">&lt;script&gt;x()&lt;/script&gt;</code></pre>',
    '',
    '```html-preview title="Verified Card" height=420 dark="base"',
    '<div>Safe widget</div>',
    '```',
  ].join('\n');

  const html = String(
    getProcessor({
      plugins: [gfm(), esmPlugins.createHtmlPreviewPlugin({ parseMarkdown })],
      remarkRehype: { allowDangerousHtml: true },
      sanitize: esmPlugins.configureMarkdownSanitizeSchema,
    }).processSync(markdown),
  );

  assert.doesNotMatch(html, /data-vb-html-title="Forged"/);
  assert.equal((html.match(/data-vb-html-preview="true"/g) || []).length, 1);
  assert.match(html, /data-vb-html-title="Verified Card"/);
  assert.match(html, /data-vb-html-height="420"/);
  assert.match(html, /data-vb-html-dark="base"/);

  const summaryHtml = String(
    getProcessor({
      plugins: [gfm(), esmPlugins.createHtmlPreviewPlugin({ summary: true, parseMarkdown })],
      remarkRehype: { allowDangerousHtml: true },
      sanitize: esmPlugins.configureMarkdownSanitizeSchema,
    }).processSync('```html-preview title="Chart"\n<div>SecretSource</div>\n```'),
  );
  assert.match(summaryHtml, /vb-html-preview-summary/);
  assert.match(summaryHtml, /交互式 HTML 演示：Chart/);
  assert.doesNotMatch(summaryHtml, /SecretSource/);

  await withDom(
    '<pre class="vb-html-preview-pre" data-vb-source-start="3" data-vb-source-end="5">' +
      '<code data-vb-html-preview="true" data-vb-html-title="Card"><div>Hi</div></code></pre>',
    () => {
      const cleanup = esmPlugins.enhanceHtmlPreviewBlocks(document.body, 'dark', {
        lazy: false,
        debounceMs: 0,
        enableSourceAndCopy: true,
        preserveSourceLineAttributes: true,
      });

      const card = document.querySelector('.vb-html-preview-card');
      assert.ok(card);
      assert.equal(card.getAttribute('data-vb-source-start'), '3');
      assert.equal(card.getAttribute('data-vb-source-end'), '5');
      assert.ok(card.querySelector('button[data-vb-action="source"]'));
      assert.ok(card.querySelector('button[data-vb-action="copy"]'));
      const iframe = card.querySelector('iframe.vb-html-preview-iframe');
      assert.equal(iframe.getAttribute('referrerpolicy'), 'no-referrer');
      assert.equal(iframe.getAttribute('src'), esmSandbox.HTML_SANDBOX_HOST_URL);

      cleanup();
    },
  );
});

test('htmlSandbox exports deterministic SHA-256 hash CSP and versioned immutable cache rules across ESM and CJS', () => {
  assert.equal(esmSandbox.HTML_SANDBOX_HOST_PATH, '/sandbox/html-host');
  assert.equal(esmSandbox.HTML_SANDBOX_RUNNER_PATH, '/sandbox/html-runner');
  assert.equal(esmSandbox.HTML_SANDBOX_HOST_URL, cjsSandbox.HTML_SANDBOX_HOST_URL);
  assert.equal(esmSandbox.HTML_SANDBOX_RUNNER_URL, cjsSandbox.HTML_SANDBOX_RUNNER_URL);
  assert.equal(esmSandbox.HTML_SANDBOX_HOST_SCRIPT_HASH, cjsSandbox.HTML_SANDBOX_HOST_SCRIPT_HASH);
  assert.equal(esmSandbox.HTML_SANDBOX_HOST_STYLE_HASH, cjsSandbox.HTML_SANDBOX_HOST_STYLE_HASH);
  assert.equal(
    esmSandbox.buildHtmlSandboxHostContentSecurityPolicy(),
    cjsSandbox.buildHtmlSandboxHostContentSecurityPolicy(),
  );
  assert.equal(esmSandbox.buildHtmlSandboxHostDocument(), cjsSandbox.buildHtmlSandboxHostDocument());
  assert.equal(
    esmSandbox.buildHtmlSandboxContentSecurityPolicy(),
    cjsSandbox.buildHtmlSandboxContentSecurityPolicy(),
  );
  assert.equal(
    esmSandbox.buildHtmlSandboxRunnerDocument(),
    cjsSandbox.buildHtmlSandboxRunnerDocument(),
  );

  const hostDoc = esmSandbox.buildHtmlSandboxHostDocument();
  const scriptMatch = hostDoc.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(scriptMatch, 'host document must contain a single deterministic inline script');
  const styleMatch = hostDoc.match(/<style>([\s\S]*?)<\/style>/);
  assert.ok(styleMatch, 'host document must contain a single deterministic inline style');
  const expectedScriptHash =
    'sha256-' + crypto.createHash('sha256').update(scriptMatch[1], 'utf8').digest('base64');
  const expectedStyleHash =
    'sha256-' + crypto.createHash('sha256').update(styleMatch[1], 'utf8').digest('base64');
  assert.equal(esmSandbox.HTML_SANDBOX_HOST_SCRIPT_HASH, expectedScriptHash);
  assert.equal(esmSandbox.HTML_SANDBOX_HOST_STYLE_HASH, expectedStyleHash);
  assert.doesNotMatch(hostDoc, /nonce=/);
  assert.doesNotMatch(hostDoc, /style="/);
  assert.ok(scriptMatch[1].includes('inner.contentWindow&&event.source===inner.contentWindow'));
  assert.ok(!scriptMatch[1].includes('setAttribute("style"'));
  assert.ok(scriptMatch[1].includes(esmSandbox.HTML_SANDBOX_RUNNER_URL));

  const hostCsp = esmSandbox.buildHtmlSandboxHostContentSecurityPolicy();
  assert.ok(hostCsp.includes(`script-src '${expectedScriptHash}'`));
  assert.ok(hostCsp.includes(`style-src '${expectedStyleHash}'`));
  assert.doesNotMatch(hostCsp, /script-src[^;]*nonce-/);
  assert.doesNotMatch(hostCsp, /script-src[^;]*'unsafe-inline'/);
  assert.doesNotMatch(hostCsp, /style-src[^;]*'unsafe-inline'/);

  const expectedHostVer = crypto
    .createHash('sha256')
    .update(`${hostCsp}\0${hostDoc}`, 'utf8')
    .digest('hex')
    .slice(0, 16);
  const runnerCsp = esmSandbox.buildHtmlSandboxContentSecurityPolicy();
  const runnerDoc = esmSandbox.buildHtmlSandboxRunnerDocument();
  const expectedRunnerVer = crypto
    .createHash('sha256')
    .update(`${runnerCsp}\0${runnerDoc}`, 'utf8')
    .digest('hex')
    .slice(0, 16);

  assert.equal(esmSandbox.HTML_SANDBOX_HOST_VERSION, expectedHostVer);
  assert.equal(esmSandbox.HTML_SANDBOX_RUNNER_VERSION, expectedRunnerVer);
  assert.equal(
    esmSandbox.buildHtmlSandboxCacheControl(
      `https://example.com${esmSandbox.HTML_SANDBOX_HOST_URL}`,
      esmSandbox.HTML_SANDBOX_HOST_VERSION,
    ),
    'public, max-age=31536000, immutable',
  );
  assert.equal(
    esmSandbox.buildHtmlSandboxCacheControl(
      `https://example.com${esmSandbox.HTML_SANDBOX_HOST_PATH}`,
      esmSandbox.HTML_SANDBOX_HOST_VERSION,
    ),
    'no-store',
  );
  assert.equal(
    esmSandbox.buildHtmlSandboxCacheControl(
      `https://example.com${esmSandbox.HTML_SANDBOX_HOST_PATH}?v=stale`,
      esmSandbox.HTML_SANDBOX_HOST_VERSION,
    ),
    'no-store',
  );
  assert.equal(
    esmSandbox.buildHtmlSandboxCacheControl(
      `https://example.com${esmSandbox.HTML_SANDBOX_HOST_URL}&v=extra`,
      esmSandbox.HTML_SANDBOX_HOST_VERSION,
    ),
    'no-store',
  );
  assert.equal(
    esmSandbox.buildHtmlSandboxCacheControl(
      `https://example.com${esmSandbox.HTML_SANDBOX_HOST_URL}&foo=bar`,
      esmSandbox.HTML_SANDBOX_HOST_VERSION,
    ),
    'no-store',
  );
});

test('htmlPreview persistentOverlay reuses cards through deferred cleanup and isolates identical blocks', async () => {
  const parseMarkdown = (md) => getProcessor({}).parse(md);
  const plugin = esmPlugins.createHtmlPreviewPlugin({
    parseMarkdown,
    themeMode: 'light',
    persistentOverlay: true,
    lazy: false,
    debounceMs: 0,
    enableSourceAndCopy: true,
    preserveSourceLineAttributes: true,
  });
  const render = (markdown) =>
    String(
      getProcessor({
        plugins: [gfm(), plugin],
        remarkRehype: { allowDangerousHtml: true },
        sanitize: esmPlugins.configureMarkdownSanitizeSchema,
      }).processSync(markdown),
    );
  const baseMarkdown = [
    'Intro paragraph',
    '',
    '```html-preview title="Alpha"',
    '<div>Alpha</div>',
    '```',
    '',
    '```html-preview title="Dup"',
    '<div>Same</div>',
    '```',
    '',
    '```html-preview title="Dup"',
    '<div>Same</div>',
    '```',
  ].join('\n');

  await withDom(
    '<div class="bytemd-preview"><div class="markdown-body"></div></div>',
    async (dom) => {
      const previewEl = dom.window.document.querySelector('.bytemd-preview');
      const markdownBody = dom.window.document.querySelector('.markdown-body');
      const applySourceRanges = () => {
        Array.from(markdownBody.querySelectorAll('pre.vb-html-preview-pre')).forEach(
          (pre, index) => {
            pre.setAttribute('data-vb-source-start', String(index * 4 + 2));
            pre.setAttribute('data-vb-source-end', String(index * 4 + 4));
          },
        );
      };
      markdownBody.innerHTML = render(baseMarkdown);
      applySourceRanges();
      let cleanup = plugin.viewerEffect({ markdownBody });
      try {
        const hosts = Array.from(previewEl.children).filter((child) =>
          child.classList.contains('vb-html-preview-overlay-host'),
        );
        assert.equal(hosts.length, 1);
        assert.equal(hosts[0].parentElement, previewEl);
        assert.equal(markdownBody.querySelectorAll('pre.vb-html-preview-pre').length, 0);

        const slots = Array.from(markdownBody.querySelectorAll('.vb-html-preview-slot'));
        assert.equal(slots.length, 3);
        const slotKeys = slots.map((slot) => slot.getAttribute('data-vb-html-slot-key'));
        assert.equal(new Set(slotKeys).size, 3);
        assert.equal(slotKeys[1].split('#')[0], slotKeys[2].split('#')[0]);
        assert.ok(slotKeys[1].endsWith('#0'));
        assert.ok(slotKeys[2].endsWith('#1'));
        slots.forEach((slot) => {
          assert.ok(slot.getAttribute('data-vb-source-start'));
          assert.ok(slot.getAttribute('data-vb-source-end'));
        });

        const cards = Array.from(hosts[0].querySelectorAll('.vb-html-preview-card'));
        assert.equal(cards.length, 3);
        const iframes = cards.map((card) => card.querySelector('iframe.vb-html-preview-iframe'));
        assert.equal(new Set(iframes).size, 3);
        assert.ok(iframes.every((iframe) => iframe && document.contains(iframe)));
        cards.forEach((card) => {
          assert.ok(card.getAttribute('data-vb-source-start'));
          assert.ok(card.getAttribute('data-vb-source-end'));
        });

        esmPlugins.syncHtmlPreviewTheme(markdownBody, 'dark');
        cards.forEach((card) => {
          assert.equal(card.querySelector('button[data-vb-action="dark-adapt"]').hidden, false);
        });

        cleanup();
        markdownBody.innerHTML = render(baseMarkdown.replace('Intro paragraph', 'Intro updated'));
        applySourceRanges();
        cleanup = plugin.viewerEffect({ markdownBody });
        const cardsAfterReuse = Array.from(hosts[0].querySelectorAll('.vb-html-preview-card'));
        assert.deepEqual(cardsAfterReuse, cards);
        cardsAfterReuse.forEach((card, index) => {
          assert.equal(card.querySelector('iframe.vb-html-preview-iframe'), iframes[index]);
          assert.equal(document.contains(iframes[index]), true);
        });

        const oldThirdCard = cards[2];
        const oldThirdIframe = iframes[2];
        const editedMarkdown = [
          'Intro updated',
          '',
          '```html-preview title="Alpha"',
          '<div>Alpha</div>',
          '```',
          '',
          '```html-preview title="Dup"',
          '<div>Same</div>',
          '```',
          '',
          '```html-preview title="Dup"',
          '<div>Edited</div>',
          '```',
        ].join('\n');
        cleanup();
        markdownBody.innerHTML = render(editedMarkdown);
        applySourceRanges();
        cleanup = plugin.viewerEffect({ markdownBody });
        assert.equal(document.contains(oldThirdCard), true);

        const slotsAfterEdit = Array.from(markdownBody.querySelectorAll('.vb-html-preview-slot'));
        assert.equal(slotsAfterEdit[0].getAttribute('data-vb-html-slot-key'), slotKeys[0]);
        assert.equal(slotsAfterEdit[1].getAttribute('data-vb-html-slot-key'), slotKeys[1]);
        assert.notEqual(slotsAfterEdit[2].getAttribute('data-vb-html-slot-key'), slotKeys[2]);
        const newThirdCard = hosts[0].lastElementChild;
        assert.notEqual(newThirdCard, oldThirdCard);
        const newThirdIframe = newThirdCard.querySelector('iframe.vb-html-preview-iframe');
        assert.notEqual(newThirdIframe, oldThirdIframe);
        assert.equal(document.contains(newThirdIframe), true);
        assert.equal(document.contains(iframes[0]), true);
        assert.equal(document.contains(iframes[1]), true);

        await new Promise((resolve) => setTimeout(resolve, 140));
        assert.equal(document.contains(oldThirdCard), false);
        assert.equal(document.contains(oldThirdIframe), false);
        assert.equal(document.contains(iframes[0]), true);
        assert.equal(document.contains(iframes[1]), true);
        assert.equal(hosts[0].querySelectorAll('.vb-html-preview-card').length, 3);
      } finally {
        previewEl.remove();
        cleanup();
      }
    },
  );
});

test('htmlPreview persistentOverlay keeps the later duplicate when an earlier duplicate is edited or deleted', async () => {
  const parseMarkdown = (md) => getProcessor({}).parse(md);
  const plugin = esmPlugins.createHtmlPreviewPlugin({
    parseMarkdown,
    themeMode: 'light',
    persistentOverlay: true,
    lazy: false,
    debounceMs: 0,
    enableSourceAndCopy: true,
  });
  const render = (markdown) =>
    String(
      getProcessor({
        plugins: [gfm(), plugin],
        remarkRehype: { allowDangerousHtml: true },
        sanitize: esmPlugins.configureMarkdownSanitizeSchema,
      }).processSync(markdown),
    );
  const baseMarkdown = [
    'Intro paragraph',
    '',
    '```html-preview title="Dup"',
    '<div>Same</div>',
    '```',
    '',
    '```html-preview title="Dup"',
    '<div>Same</div>',
    '```',
    '',
    'Tail paragraph',
  ].join('\n');

  await withDom(
    '<div class="bytemd-preview"><div class="markdown-body"></div></div>',
    async (dom) => {
      const previewEl = dom.window.document.querySelector('.bytemd-preview');
      const markdownBody = dom.window.document.querySelector('.markdown-body');
      let cleanup = null;
      const apply = (markdown) => {
        cleanup?.();
        markdownBody.innerHTML = render(markdown);
        cleanup = plugin.viewerEffect({ markdownBody });
      };

      try {
        apply(baseMarkdown);
        const host = previewEl.querySelector('.vb-html-preview-overlay-host');
        const initialSlots = Array.from(markdownBody.querySelectorAll('.vb-html-preview-slot'));
        const slotKeys = initialSlots.map((slot) => slot.getAttribute('data-vb-html-slot-key'));
        const cards = Array.from(host.querySelectorAll('.vb-html-preview-card'));
        const iframes = cards.map((card) => card.querySelector('iframe.vb-html-preview-iframe'));
        assert.equal(cards.length, 2);
        assert.ok(iframes.every((iframe) => iframe && document.contains(iframe)));

        cards[0].querySelector('button[data-vb-action="source"]').click();
        assert.equal(cards[0].getAttribute('data-vb-html-mode'), 'source');

        apply(baseMarkdown.replace('<div>Same</div>', '<div>First Edited</div>'));
        const slotsAfterEdit = Array.from(markdownBody.querySelectorAll('.vb-html-preview-slot'));
        assert.notEqual(slotsAfterEdit[0].getAttribute('data-vb-html-slot-key'), slotKeys[0]);
        assert.equal(slotsAfterEdit[1].getAttribute('data-vb-html-slot-key'), slotKeys[1]);
        assert.equal(document.contains(cards[0]), true);
        assert.equal(cards[0].hidden, true);
        assert.equal(cards[0].hasAttribute('inert'), true);
        assert.equal(cards[1].hidden, false);
        assert.equal(cards[1].getAttribute('data-vb-html-mode'), 'preview');
        assert.equal(cards[1].querySelector('iframe.vb-html-preview-iframe'), iframes[1]);
        assert.equal(document.contains(iframes[1]), true);
        assert.equal(host.querySelectorAll('.vb-html-preview-card').length, 3);

        await new Promise((resolve) => setTimeout(resolve, 140));
        assert.equal(document.contains(cards[0]), false);
        assert.equal(document.contains(iframes[0]), false);
        assert.equal(document.contains(cards[1]), true);
        assert.equal(document.contains(iframes[1]), true);

        apply(
          [
            'Intro paragraph',
            '',
            '```html-preview title="Dup"',
            '<div>Same</div>',
            '```',
            '',
            'Tail paragraph',
          ].join('\n'),
        );
        const slotsAfterDelete = Array.from(markdownBody.querySelectorAll('.vb-html-preview-slot'));
        assert.equal(slotsAfterDelete.length, 1);
        assert.equal(slotsAfterDelete[0].getAttribute('data-vb-html-slot-key'), slotKeys[1]);
        assert.equal(cards[1].hidden, false);
        assert.equal(cards[1].getAttribute('data-vb-html-mode'), 'preview');
        assert.equal(cards[1].querySelector('iframe.vb-html-preview-iframe'), iframes[1]);
        assert.equal(document.contains(iframes[1]), true);

        await new Promise((resolve) => setTimeout(resolve, 140));
        assert.equal(host.querySelectorAll('.vb-html-preview-card').length, 1);
        assert.equal(document.contains(cards[1]), true);
        assert.equal(document.contains(iframes[1]), true);
      } finally {
        previewEl.remove();
        cleanup?.();
      }
    },
  );
});

test('htmlPreview persistentOverlay keeps unchanged titled-blockquote card and matches equal-count shift edits by context', async () => {
  const parseMarkdown = (md) => getProcessor({}).parse(md);
  const plugin = esmPlugins.createHtmlPreviewPlugin({
    parseMarkdown,
    themeMode: 'light',
    persistentOverlay: true,
    lazy: false,
    debounceMs: 0,
    enableSourceAndCopy: true,
  });
  const render = (markdown) =>
    String(
      getProcessor({
        plugins: [gfm(), plugin],
        remarkRehype: { allowDangerousHtml: true },
        sanitize: esmPlugins.configureMarkdownSanitizeSchema,
      }).processSync(markdown),
    );

  await withDom(
    '<div class="bytemd-preview"><div class="markdown-body"></div></div>',
    async (dom) => {
      const previewEl = dom.window.document.querySelector('.bytemd-preview');
      const markdownBody = dom.window.document.querySelector('.markdown-body');
      let cleanup = null;
      const apply = (markdown) => {
        cleanup?.();
        markdownBody.innerHTML = render(markdown);
        cleanup = plugin.viewerEffect({ markdownBody });
      };

      try {
        // Case 1: identical fences inside separate blockquotes with headings outside each quote.
        apply(
          [
            '## Quote A',
            '',
            '> ```html-preview title="Dup"',
            '> <div>Same</div>',
            '> ```',
            '',
            '## Quote B',
            '',
            '> ```html-preview title="Dup"',
            '> <div>Same</div>',
            '> ```',
          ].join('\n'),
        );
        const host = previewEl.querySelector('.vb-html-preview-overlay-host');
        let cards = Array.from(host.querySelectorAll('.vb-html-preview-card'));
        let iframes = cards.map((card) => card.querySelector('iframe.vb-html-preview-iframe'));
        assert.equal(cards.length, 2);

        cards[1].querySelector('button[data-vb-action="source"]').click();
        assert.equal(cards[1].getAttribute('data-vb-html-mode'), 'source');

        apply(
          [
            '## Quote A',
            '',
            '> ```html-preview title="Dup"',
            '> <div>Same</div>',
            '> ```',
            '',
            '## Quote B',
            '',
            '> ```html-preview title="Dup"',
            '> <div>Second Edited</div>',
            '> ```',
          ].join('\n'),
        );
        assert.equal(cards[0].hidden, false);
        assert.equal(cards[0].getAttribute('data-vb-html-mode'), 'preview');
        assert.equal(cards[0].querySelector('iframe.vb-html-preview-iframe'), iframes[0]);
        assert.equal(document.contains(iframes[0]), true);
        assert.equal(cards[1].hidden, true);
        await new Promise((resolve) => setTimeout(resolve, 140));
        assert.equal(document.contains(cards[1]), false);

        // Case 2: equal-count update deletes first duplicate, keeps middle, and appends one at end.
        apply(
          [
            'Section A',
            '',
            '```html-preview title="Dup"',
            '<div>Same</div>',
            '```',
            '',
            'Section B',
            '',
            '```html-preview title="Dup"',
            '<div>Same</div>',
            '```',
            '',
            'Section C',
          ].join('\n'),
        );
        await new Promise((resolve) => setTimeout(resolve, 140));
        cards = Array.from(host.querySelectorAll('.vb-html-preview-card'));
        iframes = cards.map((card) => card.querySelector('iframe.vb-html-preview-iframe'));
        assert.equal(cards.length, 2);
        const [firstCard, middleCard] = cards;
        const [firstIframe, middleIframe] = iframes;

        apply(
          [
            'Section A',
            '',
            'Section B',
            '',
            '```html-preview title="Dup"',
            '<div>Same</div>',
            '```',
            '',
            'Section C',
            '',
            '```html-preview title="Dup"',
            '<div>Same</div>',
            '```',
          ].join('\n'),
        );
        assert.equal(firstCard.hidden, true);
        assert.equal(middleCard.hidden, false);
        assert.equal(middleCard.querySelector('iframe.vb-html-preview-iframe'), middleIframe);
        await new Promise((resolve) => setTimeout(resolve, 140));
        assert.equal(document.contains(firstCard), false);
        assert.equal(document.contains(firstIframe), false);
        const finalCards = Array.from(host.querySelectorAll('.vb-html-preview-card'));
        assert.equal(finalCards.length, 2);
        assert.equal(finalCards[0], middleCard);
        assert.notEqual(finalCards[1], firstCard);
        assert.notEqual(finalCards[1], middleCard);
      } finally {
        previewEl.remove();
        cleanup?.();
      }
    },
  );

  // Case 3: renaming an outside heading to match another identical block's heading must keep both
  // unchanged instances and their per-card UI modes in place.
  await withDom(
    '<div class="bytemd-preview"><div class="markdown-body"></div></div>',
    async (dom) => {
      const previewEl = dom.window.document.querySelector('.bytemd-preview');
      const markdownBody = dom.window.document.querySelector('.markdown-body');
      let cleanup = null;
      const apply = (markdown) => {
        cleanup?.();
        markdownBody.innerHTML = render(markdown);
        cleanup = plugin.viewerEffect({ markdownBody });
      };

      try {
        apply(
          [
            '## Demo draft',
            '',
            '```html-preview title="Dup"',
            '<div>Same</div>',
            '```',
            '',
            'Same paragraph',
            '',
            '## Demo',
            '',
            '```html-preview title="Dup"',
            '<div>Same</div>',
            '```',
            '',
            'Same paragraph',
          ].join('\n'),
        );
        const host = previewEl.querySelector('.vb-html-preview-overlay-host');
        const initialSlots = Array.from(markdownBody.querySelectorAll('.vb-html-preview-slot'));
        const initialKeys = initialSlots.map((slot) => slot.getAttribute('data-vb-html-slot-key'));
        const [firstCard, secondCard] = Array.from(host.querySelectorAll('.vb-html-preview-card'));
        const firstIframe = firstCard.querySelector('iframe.vb-html-preview-iframe');
        const secondIframe = secondCard.querySelector('iframe.vb-html-preview-iframe');

        secondCard.querySelector('button[data-vb-action="source"]').click();
        assert.equal(secondCard.getAttribute('data-vb-html-mode'), 'source');

        apply(
          [
            '## Demo',
            '',
            '```html-preview title="Dup"',
            '<div>Same</div>',
            '```',
            '',
            'Same paragraph',
            '',
            '## Demo',
            '',
            '```html-preview title="Dup"',
            '<div>Same</div>',
            '```',
            '',
            'Same paragraph',
          ].join('\n'),
        );
        const updatedSlots = Array.from(markdownBody.querySelectorAll('.vb-html-preview-slot'));
        const updatedKeys = updatedSlots.map((slot) => slot.getAttribute('data-vb-html-slot-key'));
        assert.deepEqual(updatedKeys, initialKeys);
        assert.equal(firstCard.hidden, false);
        assert.equal(secondCard.hidden, false);
        assert.equal(firstCard.getAttribute('data-vb-html-mode'), 'preview');
        assert.equal(secondCard.getAttribute('data-vb-html-mode'), 'source');
        assert.equal(firstCard.querySelector('iframe.vb-html-preview-iframe'), firstIframe);
        assert.equal(secondCard.querySelector('iframe.vb-html-preview-iframe'), secondIframe);
        await new Promise((resolve) => setTimeout(resolve, 140));
        assert.equal(host.querySelectorAll('.vb-html-preview-card').length, 2);
      } finally {
        previewEl.remove();
        cleanup?.();
      }
    },
  );
});

test('htmlPreview persistentOverlay isolates dark-adapt preference and re-evaluates visibility on relayout', async () => {
  const parseMarkdown = (md) => getProcessor({}).parse(md);
  const plugin = esmPlugins.createHtmlPreviewPlugin({
    parseMarkdown,
    themeMode: 'dark',
    persistentOverlay: true,
    lazy: false,
    debounceMs: 0,
    enableSourceAndCopy: true,
  });
  const render = (markdown) =>
    String(
      getProcessor({
        plugins: [gfm(), plugin],
        remarkRehype: { allowDangerousHtml: true },
        sanitize: esmPlugins.configureMarkdownSanitizeSchema,
      }).processSync(markdown),
    );

  await withDom(
    '<div class="editor-wrapper"><div class="bytemd-preview"><div class="markdown-body"></div></div></div>',
    async (dom) => {
      const previewEl = dom.window.document.querySelector('.bytemd-preview');
      const markdownBody = dom.window.document.querySelector('.markdown-body');
      let cleanup = null;
      const apply = (markdown) => {
        cleanup?.();
        markdownBody.innerHTML = render(markdown);
        cleanup = plugin.viewerEffect({ markdownBody });
      };

      try {
        apply(
          [
            '```html-preview title="Dup" dark="off"',
            '<div>Same</div>',
            '```',
            '',
            '```html-preview title="Dup" dark="off"',
            '<div>Same</div>',
            '```',
          ].join('\n'),
        );
        const host = previewEl.querySelector('.vb-html-preview-overlay-host');
        const initialCards = Array.from(host.querySelectorAll('.vb-html-preview-card'));
        assert.equal(initialCards.length, 2);
        const survivor = initialCards[1];

        apply(
          ['```html-preview title="Dup" dark="off"', '<div>Same</div>', '```'].join('\n'),
        );
        await new Promise((resolve) => setTimeout(resolve, 140));
        const survivorBtn = survivor.querySelector('button[data-vb-action="dark-adapt"]');
        survivorBtn.click();
        assert.equal(survivorBtn.getAttribute('aria-pressed'), 'true');

        apply(
          [
            '```html-preview title="Dup" dark="off"',
            '<div>Same</div>',
            '```',
            '',
            '```html-preview title="Dup" dark="off"',
            '<div>Same</div>',
            '```',
          ].join('\n'),
        );
        const afterAppend = Array.from(host.querySelectorAll('.vb-html-preview-card'));
        assert.equal(afterAppend.length, 2);
        const appended = afterAppend.find((card) => card !== survivor);
        assert.ok(appended);
        assert.equal(
          appended.querySelector('button[data-vb-action="dark-adapt"]').getAttribute('aria-pressed'),
          'false',
        );
        assert.equal(survivorBtn.getAttribute('aria-pressed'), 'true');
      } finally {
        previewEl.remove();
        cleanup?.();
      }
    },
  );

  const previousResizeObserver = globalThis.ResizeObserver;
  try {
    await withDom(
      '<div id="wrap" style="display:none"><div class="bytemd-preview"><div class="markdown-body"><pre class="vb-html-preview-pre"><code data-vb-html-preview="true" data-vb-html-title="HiddenParent"><div>Wake</div></code></pre></div></div></div>',
      async (dom) => {
        const resizeCallbacks = [];
        class MockResizeObserver {
          constructor(callback) {
            resizeCallbacks.push(callback);
          }
          observe() {}
          unobserve() {}
          disconnect() {}
        }
        dom.window.ResizeObserver = MockResizeObserver;
        globalThis.ResizeObserver = MockResizeObserver;
        const wrap = dom.window.document.getElementById('wrap');
        const previewEl = dom.window.document.querySelector('.bytemd-preview');
        const markdownBody = dom.window.document.querySelector('.markdown-body');
        const cleanup = esmPlugins.enhanceHtmlPreviewBlocks(markdownBody, 'light', {
          persistentOverlay: true,
          lazy: false,
          debounceMs: 0,
        });
        try {
          const slot = markdownBody.querySelector('.vb-html-preview-slot');
          const card = previewEl.querySelector('.vb-html-preview-card');
          assert.equal(slot.tabIndex, -1);
          assert.equal(card.hidden, true);
          assert.equal(card.querySelector('iframe.vb-html-preview-iframe'), null);

          wrap.style.display = 'block';
          resizeCallbacks.forEach((callback) => callback([]));
          await new Promise((resolve) => setTimeout(resolve, 40));

          assert.equal(slot.tabIndex, 0);
          assert.equal(card.hidden, false);
          assert.ok(card.querySelector('iframe.vb-html-preview-iframe'));
        } finally {
          wrap.remove();
          cleanup();
        }
      },
    );
  } finally {
    if (previousResizeObserver === undefined) {
      delete globalThis.ResizeObserver;
    } else {
      globalThis.ResizeObserver = previousResizeObserver;
    }
  }
});

test('htmlPreview persistentOverlay arms guards on cards that lazy-mount or become visible while another sandbox holds focus', async () => {
  const previousIntersectionObserver = globalThis.IntersectionObserver;
  try {
    await withDom(
      '<div class="bytemd-preview"><div class="markdown-body">' +
        '<pre><code data-vb-html-preview="true" data-vb-html-title="A"><div>A</div></code></pre>' +
        '<pre><code data-vb-html-preview="true" data-vb-html-title="B"><div>B</div></code></pre>' +
        '<details><summary>Folded</summary><pre><code data-vb-html-preview="true" data-vb-html-title="C"><div>C</div></code></pre></details>' +
        '</div></div>',
      (dom) => {
        const observers = [];
        class MockIntersectionObserver {
          constructor(callback) {
            this.callback = callback;
            this.target = null;
            observers.push(this);
          }
          observe(target) {
            this.target = target;
          }
          unobserve() {}
          disconnect() {}
          trigger(isIntersecting) {
            this.callback([{ target: this.target, isIntersecting }]);
          }
        }
        dom.window.IntersectionObserver = MockIntersectionObserver;
        globalThis.IntersectionObserver = MockIntersectionObserver;

        const previewEl = dom.window.document.querySelector('.bytemd-preview');
        const markdownBody = dom.window.document.querySelector('.markdown-body');
        const details = markdownBody.querySelector('details');
        const cleanup = esmPlugins.enhanceHtmlPreviewBlocks(markdownBody, 'light', {
          persistentOverlay: true,
          lazy: true,
          debounceMs: 0,
        });
        try {
          const cards = Array.from(previewEl.querySelectorAll('.vb-html-preview-card'));
          assert.equal(cards.length, 3);
          assert.equal(observers.length, 2);

          observers[0].trigger(true);
          const iframeA = cards[0].querySelector('iframe.vb-html-preview-iframe');
          assert.ok(iframeA);
          iframeA.focus();

          const bBefore = cards[1].querySelector('[data-vb-focus-guard="before"]');
          const bAfter = cards[1].querySelector('[data-vb-focus-guard="after"]');
          assert.equal(cards[1].querySelector('iframe.vb-html-preview-iframe'), null);
          assert.equal(bBefore.tabIndex, -1);
          assert.equal(bAfter.tabIndex, -1);

          observers[1].trigger(true);
          const iframeB = cards[1].querySelector('iframe.vb-html-preview-iframe');
          assert.ok(iframeB);
          assert.equal(bBefore.tabIndex, 0);
          assert.equal(bAfter.tabIndex, 0);
          assert.equal(iframeB.tabIndex, -1);
          assert.equal(dom.window.document.activeElement, iframeA);

          details.open = true;
          details.dispatchEvent(new dom.window.Event('toggle'));
          assert.equal(observers.length, 3);
          observers[2].trigger(true);
          const iframeC = cards[2].querySelector('iframe.vb-html-preview-iframe');
          const cBefore = cards[2].querySelector('[data-vb-focus-guard="before"]');
          const cAfter = cards[2].querySelector('[data-vb-focus-guard="after"]');
          assert.ok(iframeC);
          assert.equal(cBefore.tabIndex, 0);
          assert.equal(cAfter.tabIndex, 0);
          assert.equal(iframeC.tabIndex, -1);

          details.open = false;
          details.dispatchEvent(new dom.window.Event('toggle'));
          assert.equal(cBefore.tabIndex, -1);
          assert.equal(cAfter.tabIndex, -1);

          details.open = true;
          details.dispatchEvent(new dom.window.Event('toggle'));
          assert.equal(cards[2].querySelector('iframe.vb-html-preview-iframe'), iframeC);
          assert.equal(cBefore.tabIndex, 0);
          assert.equal(cAfter.tabIndex, 0);
          assert.equal(iframeC.tabIndex, -1);
        } finally {
          previewEl.remove();
          cleanup();
        }
      },
    );
  } finally {
    if (previousIntersectionObserver === undefined) {
      delete globalThis.IntersectionObserver;
    } else {
      globalThis.IntersectionObserver = previousIntersectionObserver;
    }
  }
});

test('htmlPreview persistentOverlay configures lazy root and keeps inline fallbacks intact', async () => {
  const previousIntersectionObserver = globalThis.IntersectionObserver;
  try {
    await withDom(
      '<div class="bytemd-preview"><div class="markdown-body"><pre class="vb-html-preview-pre"><code data-vb-html-preview="true" data-vb-html-title="Lazy"><div>Lazy</div></code></pre></div></div>',
      (dom) => {
        const observed = [];
        class MockIntersectionObserver {
          constructor(callback, options) {
            this.callback = callback;
            this.options = options;
            observed.push(this);
          }
          observe() {}
          unobserve() {}
          disconnect() {}
        }
        dom.window.IntersectionObserver = MockIntersectionObserver;
        globalThis.IntersectionObserver = MockIntersectionObserver;
        const previewEl = dom.window.document.querySelector('.bytemd-preview');
        const markdownBody = dom.window.document.querySelector('.markdown-body');
        const cleanup = esmPlugins.enhanceHtmlPreviewBlocks(markdownBody, 'light', {
          persistentOverlay: true,
          lazy: true,
          debounceMs: 0,
        });
        try {
          assert.equal(observed.length, 1);
          assert.equal(observed[0].options.root, previewEl);
          assert.equal(observed[0].options.rootMargin, '300px 0px');
          const host = Array.from(previewEl.children).find((child) =>
            child.classList.contains('vb-html-preview-overlay-host'),
          );
          assert.ok(host);
          assert.equal(host.querySelectorAll('.vb-html-preview-card').length, 1);
          assert.equal(host.querySelector('iframe.vb-html-preview-iframe'), null);
        } finally {
          previewEl.remove();
          cleanup();
        }
      },
    );
  } finally {
    if (previousIntersectionObserver === undefined) {
      delete globalThis.IntersectionObserver;
    } else {
      globalThis.IntersectionObserver = previousIntersectionObserver;
    }
  }

  await withDom(
    '<div class="bytemd-preview"><div class="markdown-body"><pre class="vb-html-preview-pre" data-vb-source-start="2" data-vb-source-end="4"><code data-vb-html-preview="true" data-vb-html-title="Default"><div>Inline</div></code></pre></div></div>',
    (dom) => {
      const previewEl = dom.window.document.querySelector('.bytemd-preview');
      const markdownBody = dom.window.document.querySelector('.markdown-body');
      const cleanup = esmPlugins.enhanceHtmlPreviewBlocks(markdownBody, 'light', {
        lazy: false,
        debounceMs: 0,
      });
      try {
        assert.ok(markdownBody.querySelector('.vb-html-preview-card'));
        assert.equal(previewEl.querySelector('.vb-html-preview-overlay-host'), null);
      } finally {
        cleanup();
      }
    },
  );

  await withDom(
    '<div id="root"><pre class="vb-html-preview-pre" data-vb-source-start="3" data-vb-source-end="5"><code data-vb-html-preview="true" data-vb-html-title="Fallback"><div>Fallback</div></code></pre></div>',
    (dom) => {
      const root = dom.window.document.getElementById('root');
      const cleanup = esmPlugins.enhanceHtmlPreviewBlocks(root, 'light', {
        persistentOverlay: true,
        lazy: false,
        debounceMs: 0,
        preserveSourceLineAttributes: true,
      });
      try {
        const card = root.querySelector('.vb-html-preview-card');
        assert.ok(card);
        assert.equal(card.getAttribute('data-vb-source-start'), '3');
        assert.equal(card.getAttribute('data-vb-source-end'), '5');
        assert.equal(dom.window.document.querySelector('.vb-html-preview-overlay-host'), null);
      } finally {
        cleanup();
      }
    },
  );
});

test('extendedSyntax and diagrams handle formatting, XSS sanitization, and request ownership', async () => {
  const html = String(
    getProcessor({
      plugins: [esmPlugins.extendedSyntaxPlugin()],
      remarkRehype: { allowDangerousHtml: true },
    }).processSync('==mark== ~sub~ ^sup^\n\n*[VB]: VanBlog\n\nUsing VB today.'),
  );

  assert.match(html, /<mark>mark<\/mark>/);
  assert.match(html, /<sub>sub<\/sub>/);
  assert.match(html, /<sup>sup<\/sup>/);
  assert.match(html, /<abbr title="VanBlog">VB<\/abbr>/);

  await withDom('<pre><code class="language-wavedrom">{"signal":[]}</code></pre>', async () => {
    const cleanSvg = esmPlugins.sanitizeDiagramSvg(
      '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script><foreignObject>bad</foreignObject><rect width="10" height="10" onclick="alert(2)" style="fill:red"/></svg>',
    );
    assert.doesNotMatch(cleanSvg, /<script|foreignObject|onclick|style=/i);
    assert.match(cleanSvg, /<rect/);

    let resolveFirst;
    const firstPromise = new Promise((resolve) => {
      resolveFirst = resolve;
    });
    let callCount = 0;
    const renderWaveDrom = () => {
      callCount += 1;
      return callCount === 1
        ? firstPromise
        : Promise.resolve('<svg data-theme="dark"><rect width="8" height="8"/></svg>');
    };

    const lightRun = esmPlugins.renderDiagramBlocks(document.body, 'light', { renderWaveDrom });
    const darkRun = esmPlugins.renderDiagramBlocks(document.body, 'dark', { renderWaveDrom });
    resolveFirst('<svg data-theme="light"><rect width="8" height="8"/></svg>');
    await Promise.all([lightRun, darkRun]);

    assert.equal(document.querySelector('svg')?.getAttribute('data-theme'), 'dark');
  });
});

test('mermaidTheme and markdownTheme compute consistent light/dark configs and CSS bundles', () => {
  assert.equal(esmPlugins.normalizeMermaidThemeMode('dark'), 'dark');
  assert.equal(esmPlugins.normalizeMermaidThemeMode('auto'), 'light');
  assert.equal(esmPlugins.normalizeMermaidThemeMode(undefined), 'light');

  const websiteLight = esmPlugins.getMermaidConfig('light');
  assert.equal(websiteLight.theme, 'default');
  assert.equal(websiteLight.darkMode, false);
  assert.equal(websiteLight.startOnLoad, true);
  assert.equal(websiteLight.securityLevel, 'strict');
  assert.equal(websiteLight.htmlLabels, false);
  assert.deepEqual(websiteLight.flowchart, { htmlLabels: false });
  assert.equal(websiteLight.fontFamily, esmPlugins.WEBSITE_MERMAID_FONT_FAMILY);

  const websiteDark = esmPlugins.getMermaidConfig('dark');
  assert.equal(websiteDark.securityLevel, 'strict');
  assert.equal(websiteDark.htmlLabels, false);
  assert.deepEqual(websiteDark.flowchart, { htmlLabels: false });

  const adminDark = esmPlugins.getMermaidConfig('dark', {
    startOnLoad: false,
    fontFamily: esmPlugins.ADMIN_MERMAID_FONT_FAMILY,
    strictSecurity: true,
    includeDarkModeFlag: false,
  });
  assert.equal(adminDark.theme, 'dark');
  assert.equal(adminDark.securityLevel, 'strict');
  assert.equal(adminDark.htmlLabels, false);
  assert.deepEqual(adminDark.flowchart, { htmlLabels: false });
  assert.equal('darkMode' in adminDark, false);

  const compiledSite = compileStyleConfig(STYLE_PRESETS[0].config);
  const compiledAdmin = compileAdminStyleConfig(undefined);

  const matchSiteCss = esmPlugins.buildAdminMarkdownTokenCss(compiledSite, compiledAdmin, 'match-site');
  assert.match(matchSiteCss, /\.document-viewer\.light/);
  assert.match(matchSiteCss, /--vb-md-code-panel-bg: var\(--vb-color-code-bg\);/);

  const paperCss = esmPlugins.buildAdminMarkdownTokenCss(compiledSite, compiledAdmin, 'writing-paper');
  assert.match(paperCss, /max-width: \d+ch !important;/);

  assert.equal(esmPlugins.getMarkdownThemeId('/markdown-themes/github-dark.css?v=2.1.9'), 'github-dark');
  assert.equal(
    esmPlugins.resolveMarkdownThemeUrl('light', { styleConfig: STYLE_PRESETS[0].config }),
    compiledSite.lightPalette.id,
  );
  assert.deepEqual(
    esmPlugins.resolveMarkdownThemeConfig({ styleConfig: STYLE_PRESETS[0].config }),
    {
      markdownLightThemeUrl: compiledSite.lightPalette.id,
      markdownDarkThemeUrl: compiledSite.darkPalette.id,
    },
  );
});

test('renderMermaidBlocks sanitizes SVG by default and createMermaidPlugin disconnects observer on cleanup', async () => {
  await withDom(
    '<pre><code class="language-mermaid">graph TD; A-->B</code></pre>',
    async () => {
      let initializedConfig = null;
      const loadMermaid = async () => ({
        initialize(config) {
          initializedConfig = config;
        },
        async render() {
          return {
            svg: '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script><foreignObject><div>bad</div></foreignObject><rect width="10" height="10" onload="alert(2)" /></svg>',
          };
        },
      });

      await esmPlugins.renderMermaidBlocks(document.body, 'light', { loadMermaid });
      assert.equal(initializedConfig?.securityLevel, 'strict');
      assert.equal(initializedConfig?.htmlLabels, false);
      const rendered = document.querySelector('.bytemd-mermaid');
      assert.ok(rendered);
      assert.equal(rendered.querySelector('script'), null);
      assert.equal(rendered.querySelector('foreignObject'), null);
      assert.equal(rendered.querySelector('rect')?.getAttribute('onload'), null);
      assert.ok(rendered.querySelector('rect'));

      let disconnected = 0;
      const OriginalObserver = globalThis.MutationObserver;
      globalThis.MutationObserver = class MockObserver {
        observe() {}
        disconnect() {
          disconnected += 1;
        }
      };
      try {
        const plugin = esmPlugins.createMermaidPlugin('light', {
          loadMermaid,
          observeMutations: true,
        });
        const cleanup = plugin.viewerEffect({ markdownBody: document.body });
        assert.equal(typeof cleanup, 'function');
        cleanup();
        assert.equal(disconnected, 1);
      } finally {
        globalThis.MutationObserver = OriginalObserver;
      }
    },
  );
});

test('enqueueMermaidRender serializes concurrent tasks and keeps queue alive after rejections', async () => {
  const order = [];
  let releaseFirst;
  const firstGate = new Promise((resolve) => {
    releaseFirst = resolve;
  });

  const first = esmPlugins.enqueueMermaidRender(async () => {
    order.push('first:start');
    await firstGate;
    order.push('first:fail');
    throw new Error('boom');
  });
  const second = esmPlugins.enqueueMermaidRender(async () => {
    order.push('second:start');
    return 'ok';
  });

  await Promise.resolve();
  assert.deepEqual(order, ['first:start']);
  releaseFirst();

  await assert.rejects(first, /boom/);
  assert.equal(await second, 'ok');
  assert.deepEqual(order, ['first:start', 'first:fail', 'second:start']);
});

test('createHtmlPreviewPlugin exposes editor actions and cheatsheet only when withActions is enabled', () => {
  const viewerOnly = esmPlugins.createHtmlPreviewPlugin({ themeMode: 'light' });
  assert.equal(viewerOnly.actions, undefined);

  const editorPlugin = esmPlugins.createHtmlPreviewPlugin({
    themeMode: 'light',
    withActions: true,
  });
  assert.ok(Array.isArray(editorPlugin.actions));
  assert.equal(editorPlugin.actions.length, 1);

  const action = editorPlugin.actions[0];
  assert.equal(action.cheatsheet, '```html-preview');
  assert.ok(typeof action.icon === 'string' && action.icon.includes('<svg'));
  assert.equal(action.handler.type, 'dropdown');
  assert.equal(action.handler.actions.length, 2);

  const inserted = [];
  let focused = 0;
  const mockCtx = {
    appendBlock(text) {
      inserted.push(text);
      return { line: 4 };
    },
    editor: {
      setSelection() {},
      focus() {
        focused += 1;
      },
    },
    codemirror: {
      Pos(line, ch) {
        return { line, ch };
      },
    },
  };

  action.handler.actions[0].handler.click(mockCtx);
  action.handler.actions[1].handler.click(mockCtx);

  assert.equal(inserted.length, 2);
  assert.match(inserted[0], /^```html-preview\b/);
  assert.match(inserted[1], /html\[data-theme="dark"\]/);
  assert.equal(focused, 2);
});

test('createDiagramPlugin and extendedSyntaxPlugin expose opt-in editor cheatsheet actions', () => {
  const defaultDiagram = esmPlugins.createDiagramPlugin('light', () => {});
  assert.equal(defaultDiagram.actions, undefined);

  const editorDiagram = esmPlugins.createDiagramPlugin('light', () => {}, { withActions: true });
  assert.equal(editorDiagram.actions?.length, 1);
  assert.equal(editorDiagram.actions[0].cheatsheet, '```wavedrom');
  assert.ok(editorDiagram.actions[0].icon.includes('<svg'));

  let insertedWave = '';
  editorDiagram.actions[0].handler.click({
    appendBlock(text) {
      insertedWave = text;
      return { line: 0 };
    },
    editor: { setSelection() {}, focus() {} },
    codemirror: { Pos: (line, ch) => ({ line, ch }) },
  });
  const waveJson = insertedWave.replace(/^```wavedrom\n/, '').replace(/\n```$/, '');
  assert.ok(Array.isArray(JSON.parse(waveJson).signal));

  const defaultExtended = esmPlugins.extendedSyntaxPlugin();
  assert.equal(defaultExtended.actions, undefined);

  const editorExtended = esmPlugins.extendedSyntaxPlugin({ withActions: true });
  assert.equal(editorExtended.actions?.length, 1);
  const subActions = editorExtended.actions[0].handler.actions;
  assert.deepEqual(
    subActions.map((item) => item.cheatsheet),
    ['==高亮==', '\\~下标\\~', '^上标^', '*[缩写]: 说明'],
  );
  subActions.forEach((item) => {
    assert.ok(typeof item.icon === 'string' && item.icon.includes('<svg'));
  });
});

function createStatefulCodeMirrorCtx(initialText, initialSelection) {
  let lines = initialText.split('\n');
  let selFrom = initialSelection?.from ?? { line: 0, ch: 0 };
  let selTo = initialSelection?.to ?? selFrom;

  const Pos = (line, ch) => ({ line, ch });
  const clampPos = (pos) => {
    const line = Math.max(0, Math.min(pos.line, lines.length - 1));
    const ch =
      typeof pos.ch === 'number'
        ? Math.max(0, Math.min(pos.ch, lines[line].length))
        : lines[line].length;
    return { line, ch };
  };
  const comparePos = (a, b) => (a.line !== b.line ? a.line - b.line : a.ch - b.ch);

  const editor = {
    lineCount: () => lines.length,
    getLine: (n) => lines[n],
    getValue: () => lines.join('\n'),
    getCursor: () => selTo,
    somethingSelected: () => comparePos(selFrom, selTo) !== 0,
    listSelections: () => [{ from: () => selFrom, to: () => selTo }],
    findWordAt: (pos) => ({ from: () => clampPos(pos), to: () => clampPos(pos) }),
    getRange: (from, to) => {
      const start = clampPos(from);
      const end = clampPos(to);
      if (comparePos(start, end) >= 0) return '';
      if (start.line === end.line) {
        return lines[start.line].slice(start.ch, end.ch);
      }
      return [
        lines[start.line].slice(start.ch),
        ...lines.slice(start.line + 1, end.line),
        lines[end.line].slice(0, end.ch),
      ].join('\n');
    },
    replaceRange: (text, from, to = from) => {
      const start = clampPos(from);
      const end = clampPos(to);
      const prefix = lines[start.line].slice(0, start.ch);
      const suffix = lines[end.line].slice(end.ch);
      const inserted = (prefix + text + suffix).split('\n');
      lines.splice(start.line, end.line - start.line + 1, ...inserted);
      const endLine = start.line + inserted.length - 1;
      const endCh = inserted[inserted.length - 1].length - suffix.length;
      selFrom = { line: endLine, ch: endCh };
      selTo = { line: endLine, ch: endCh };
    },
    setSelection: (from, to = from) => {
      selFrom = clampPos(from);
      selTo = clampPos(to);
    },
    focus: () => {},
  };

  // Mirrors ByteMD 1.22.0 createEditorUtils.appendBlock, including the EOF line-number overshoot.
  const appendBlock = (content) => {
    const cursor = editor.getCursor();
    let emptyLine = -1;
    for (let i = cursor.line; i < editor.lineCount(); i += 1) {
      if (!editor.getLine(i).trim()) {
        emptyLine = i;
        break;
      }
    }
    if (emptyLine === -1) {
      editor.replaceRange('\n', Pos(editor.lineCount()));
      emptyLine = editor.lineCount();
    }
    editor.replaceRange('\n' + content, Pos(emptyLine));
    return Pos(emptyLine + 1, 0);
  };

  return { editor, codemirror: { Pos }, appendBlock };
}

test('block editor actions position cursor and selection accurately across empty, EOF, and mid-doc cases', () => {
  const abbrAction = esmPlugins
    .extendedSyntaxPlugin({ withActions: true })
    .actions[0].handler.actions.find((item) => item.cheatsheet === '*[缩写]: 说明');
  const htmlActions = esmPlugins
    .createHtmlPreviewPlugin({ themeMode: 'light', withActions: true })
    .actions[0].handler.actions;
  const waveAction = esmPlugins.createDiagramPlugin('light', () => {}, { withActions: true })
    .actions[0];

  for (const scenario of [
    { name: 'empty', text: '', cursor: { line: 0, ch: 0 }, expectedStartLine: 1 },
    { name: 'eof-no-newline', text: 'HTML', cursor: { line: 0, ch: 4 }, expectedStartLine: 2 },
    {
      name: 'between-paragraphs',
      text: 'HTML\n\nSecond',
      cursor: { line: 0, ch: 0 },
      expectedStartLine: 2,
    },
  ]) {
    const abbrCtx = createStatefulCodeMirrorCtx(scenario.text, {
      from: scenario.cursor,
      to: scenario.cursor,
    });
    abbrAction.handler.click(abbrCtx);
    const abbrSel = abbrCtx.editor.listSelections()[0];
    assert.equal(
      abbrSel.from().line,
      scenario.expectedStartLine,
      `${scenario.name}: abbr selection line`,
    );
    assert.equal(
      abbrCtx.editor.getRange(abbrSel.from(), abbrSel.to()),
      'HTML',
      `${scenario.name}: abbr placeholder selected`,
    );
    if (scenario.name === 'between-paragraphs') {
      assert.match(
        abbrCtx.editor.getValue(),
        /HTML\n\n\*\[HTML\]: HyperText Markup Language\n\nSecond/,
      );
    }

    for (const blockAction of [...htmlActions, waveAction]) {
      const ctx = createStatefulCodeMirrorCtx(scenario.text, {
        from: scenario.cursor,
        to: scenario.cursor,
      });
      blockAction.handler.click(ctx);
      const cursor = ctx.editor.getCursor();
      assert.equal(cursor.line, scenario.expectedStartLine + 1);
      assert.equal(cursor.ch, 0);
      assert.match(ctx.editor.getLine(scenario.expectedStartLine), /^```(html-preview|wavedrom)\b/);
    }
  }
});

test('inline extended syntax actions toggle cleanly on single-line and multi-line selections', () => {
  const subActions = esmPlugins.extendedSyntaxPlugin({ withActions: true }).actions[0].handler
    .actions;
  const markAction = subActions.find((item) => item.cheatsheet === '==高亮==');
  const subAction = subActions.find((item) => item.cheatsheet === '\\~下标\\~');
  const supAction = subActions.find((item) => item.cheatsheet === '^上标^');

  const singleCtx = createStatefulCodeMirrorCtx('H2O', {
    from: { line: 0, ch: 1 },
    to: { line: 0, ch: 2 },
  });
  subAction.handler.click(singleCtx);
  assert.equal(singleCtx.editor.getValue(), 'H\\~2\\~O');
  assert.equal(
    singleCtx.editor.getRange(
      singleCtx.editor.listSelections()[0].from(),
      singleCtx.editor.listSelections()[0].to(),
    ),
    '2',
  );
  subAction.handler.click(singleCtx);
  assert.equal(singleCtx.editor.getValue(), 'H2O');
  assert.equal(
    singleCtx.editor.getRange(
      singleCtx.editor.listSelections()[0].from(),
      singleCtx.editor.listSelections()[0].to(),
    ),
    '2',
  );

  for (const [action, marker] of [
    [markAction, '=='],
    [subAction, '\\~'],
    [supAction, '^'],
  ]) {
    const multiCtx = createStatefulCodeMirrorCtx('foo\nbar', {
      from: { line: 0, ch: 0 },
      to: { line: 1, ch: 3 },
    });
    action.handler.click(multiCtx);
    assert.equal(multiCtx.editor.getValue(), `${marker}foo\nbar${marker}`);
    assert.equal(
      multiCtx.editor.getRange(
        multiCtx.editor.listSelections()[0].from(),
        multiCtx.editor.listSelections()[0].to(),
      ),
      'foo\nbar',
    );
    action.handler.click(multiCtx);
    assert.equal(multiCtx.editor.getValue(), 'foo\nbar');
    assert.equal(
      multiCtx.editor.getRange(
        multiCtx.editor.listSelections()[0].from(),
        multiCtx.editor.listSelections()[0].to(),
      ),
      'foo\nbar',
    );
  }
});

test('LinkTarget adds target=_blank only to external http(s) links and preserves anchors and footnotes', () => {
  const processor = getProcessor({
    plugins: [gfm(), esmPlugins.LinkTarget()],
    sanitize: esmPlugins.configureMarkdownSanitizeSchema,
  });

  const md = [
    '[External](https://example.com/docs)',
    '[Anchor](#section-1)',
    '[Relative](/post/hello)',
    '[Email](mailto:hi@example.com)',
    'Body with footnote[^1].',
    '',
    '[^1]: Footnote body.',
  ].join('\n');

  const html = String(processor.processSync(md));

  assert.match(html, /<a href="https:\/\/example\.com\/docs"[^>]*target="_blank"[^>]*rel="noopener noreferrer"/);
  assert.doesNotMatch(html, /<a href="#section-1"[^>]*target="_blank"/);
  assert.doesNotMatch(html, /<a href="\/post\/hello"[^>]*target="_blank"/);
  assert.doesNotMatch(html, /<a href="mailto:hi@example\.com"[^>]*target="_blank"/);
  assert.doesNotMatch(html, /href="#user-content-fn-1"[^>]*target="_blank"/);
  assert.doesNotMatch(html, /href="#user-content-fnref-1"[^>]*target="_blank"/);
});

test('blockquote callouts render GitHub-style alerts with default and custom titles', () => {
  const processor = getProcessor({
    plugins: [esmPlugins.customContainer({ remarkDirective })],
    sanitize: esmPlugins.configureMarkdownSanitizeSchema,
  });

  const md = [
    '> [!NOTE]',
    '> Basic note content.',
    '',
    '> [!IMPORTANT] Breaking Change',
    '> Review migration steps before deploying.',
    '',
    '> [!CAUTION]',
    '> Irreversible operation.',
  ].join('\n');

  const html = String(processor.processSync(md));
  assert.match(html, /class="custom-container note vb-callout vb-callout--note"/);
  assert.match(html, /class="custom-container-title note"[^>]*>Note</);
  assert.match(html, /Basic note content\./);

  assert.match(html, /class="custom-container important vb-callout vb-callout--important"/);
  assert.match(html, /class="custom-container-title important"[^>]*>Breaking Change</);
  assert.match(html, /Review migration steps before deploying\./);

  assert.match(html, /class="custom-container danger vb-callout vb-callout--caution"/);
  assert.match(html, /class="custom-container-title danger"[^>]*>Caution</);
});

test('codeBlock parses fence title, line numbers, and highlight ranges without polluting copied code', () => {
  assert.deepEqual(
    esmPlugins.parseCodeFenceMeta('title="src/app.ts" {1,3-4} showLineNumbers'),
    {
      title: 'src/app.ts',
      highlightLines: [1, 3, 4],
      showLineNumbers: true,
    },
  );

  const md = '```ts title="demo.ts" {2}\nconst a = 1;\nconst b = 2;\nconst c = 3;\n```';
  const html = String(
    getProcessor({
      plugins: [esmPlugins.createCodeBlockPlugin({ maxLines: 15 })],
      sanitize: esmPlugins.configureMarkdownSanitizeSchema,
    }).processSync(md),
  );

  assert.match(html, /class="code-block-title"[^>]*>demo\.ts</);
  assert.match(html, /code-has-line-numbers/);
  assert.match(html, /class="code-line code-line--highlighted"[^>]*data-line="2"/);

  withDom(html, () => {
    const copied = [];
    const cleanup = esmPlugins.enhanceCodeBlocks(document.body, 15, {
      copyText: (code) => copied.push(code),
    });
    document.querySelector('.code-copy-btn').click();
    assert.deepEqual(copied, ['const a = 1;\nconst b = 2;\nconst c = 3;']);
    cleanup();
  });
});

test('extendedSyntax supports multi-line abbreviation blocks and CJK/symbol abbreviations', () => {
  const processor = getProcessor({
    plugins: [esmPlugins.extendedSyntaxPlugin()],
    sanitize: esmPlugins.configureMarkdownSanitizeSchema,
  });

  const md = [
    'Use C++ and 人工智能 with HTTP today.',
    '',
    '*[C++]: C Plus Plus',
    '*[人工智能]: Artificial Intelligence',
    '*[HTTP]: Hypertext Transfer Protocol',
  ].join('\n');

  const html = String(processor.processSync(md));
  assert.match(html, /<abbr title="C Plus Plus">C\+\+<\/abbr>/);
  assert.match(html, /<abbr title="Artificial Intelligence">人工智能<\/abbr>/);
  assert.match(html, /<abbr title="Hypertext Transfer Protocol">HTTP<\/abbr>/);
  assert.doesNotMatch(html, /\*\[HTTP\]/);
});
