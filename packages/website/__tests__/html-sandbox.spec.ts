import { createHash } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildContentSecurityPolicy } from '../proxy';
import {
  HTML_SANDBOX_HOST_PATH,
  HTML_SANDBOX_HOST_SCRIPT_HASH,
  HTML_SANDBOX_HOST_STYLE_HASH,
  HTML_SANDBOX_HOST_URL,
  HTML_SANDBOX_HOST_VERSION,
  HTML_SANDBOX_IMMUTABLE_CACHE_CONTROL,
  HTML_SANDBOX_RUNNER_PATH,
  HTML_SANDBOX_RUNNER_URL,
  HTML_SANDBOX_RUNNER_VERSION,
  buildHtmlSandboxCacheControl,
  buildHtmlSandboxContentSecurityPolicy,
  buildHtmlSandboxHostContentSecurityPolicy,
  buildHtmlSandboxHostDocument,
  buildHtmlSandboxRunnerDocument,
  injectSandboxPrelude,
} from '../utils/htmlSandbox';
import { GET as getHtmlHost } from '../app/sandbox/html-host/route';
import { GET as getHtmlRunner } from '../app/sandbox/html-runner/route';

const reqFromAdmin = createRequire(path.resolve(__dirname, '../../admin/package.json'));
const reqFromWebsite = createRequire(path.resolve(__dirname, '../package.json'));
const { chromium } = reqFromAdmin('@playwright/test');
const esbuild = createRequire(reqFromWebsite.resolve('vitest'))('esbuild');

function resolveChromiumExecutablePath(): string | undefined {
  const candidates = [
    process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
    typeof chromium.executablePath === 'function' ? chromium.executablePath() : '',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ].filter(Boolean) as string[];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  const cacheRoot =
    process.env.PLAYWRIGHT_BROWSERS_PATH || path.join(os.homedir(), '.cache', 'ms-playwright');
  if (fs.existsSync(cacheRoot)) {
    const entries = fs
      .readdirSync(cacheRoot, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && /^chromium-\d+$/.test(entry.name))
      .sort(
        (a, b) =>
          Number(b.name.replace('chromium-', '')) - Number(a.name.replace('chromium-', '')),
      );
    for (const entry of entries) {
      const linux64 = path.join(cacheRoot, entry.name, 'chrome-linux64', 'chrome');
      if (fs.existsSync(linux64)) return linux64;
      const linux = path.join(cacheRoot, entry.name, 'chrome-linux', 'chrome');
      if (fs.existsSync(linux)) return linux;
    }
  }
  return undefined;
}

const chromiumExecutablePath = resolveChromiumExecutablePath();
const requireBrowserTests =
  process.env.CI === 'true' || process.env.VANBLOG_REQUIRE_BROWSER_TESTS === '1';
const itWithChromium = requireBrowserTests ? it : it.skipIf(!chromiumExecutablePath);

describe('HTML sandbox protocol and route handler', () => {
  it('builds a zero-network strict sandbox CSP without unsafe-eval or external origins', () => {
    const csp = buildHtmlSandboxContentSecurityPolicy();
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("script-src 'unsafe-inline'");
    expect(csp).toContain("style-src 'unsafe-inline'");
    expect(csp).toContain('img-src data: blob:');
    expect(csp).toContain('font-src data:');
    expect(csp).toContain('media-src data: blob:');
    expect(csp).toContain("connect-src 'none'");
    expect(csp).toContain("form-action 'none'");
    expect(csp).toContain("frame-src 'none'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("base-uri 'none'");
    expect(csp).toContain("frame-ancestors 'self'");
    expect(csp).not.toContain("'unsafe-eval'");
    expect(csp).not.toContain('https:');
    expect(csp).not.toMatch(/sandbox(?:\s|;|$)/);
  });

  it('injects prelude cleanly into full documents, html-only docs, and fragments while escaping </script>', () => {
    const token = 'tok_</script><img src=x>';

    const fullDoc = injectSandboxPrelude(
      '<!doctype html><html><head><title>Demo</title></head><body><h1>Hi</h1></body></html>',
      'dark',
      token,
    );
    expect(fullDoc).toContain('<head><meta name="referrer" content="no-referrer"><script>');
    expect(fullDoc).not.toContain('tok_</script>');
    expect(fullDoc).toContain('\\u003c/script>');
    expect(fullDoc).toContain('var INITIAL_THEME="dark";');

    const withHeaderTagOnly = injectSandboxPrelude(
      '<html><body><header>Top</header><p>Body</p></body></html>',
      'light',
      'abcdef0123456789',
    );
    expect(withHeaderTagOnly).toMatch(/^<html><head><meta charset="utf-8"><meta name="referrer"/);
    expect(withHeaderTagOnly).toContain('<header>Top</header>');

    const fragment = injectSandboxPrelude('<div>Hello</div><script>window.x=1</script>', 'dark', 'abcdef0123456789');
    expect(fragment).toMatch(/^<!doctype html><html><head><meta charset="utf-8"><meta name="referrer"/);
    expect(fragment).toContain('<body><div>Hello</div><script>window.x=1</script></body></html>');
  });

  it('serves a self-guarding runner route with strict CSP, noindex, and versioned immutable caching', async () => {
    const res = await getHtmlRunner();
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('text/html; charset=utf-8');
    expect(res.headers.get('content-security-policy')).toBe(
      buildHtmlSandboxContentSecurityPolicy(),
    );
    expect(res.headers.get('x-robots-tag')).toBe('noindex, nofollow');
    expect(res.headers.get('referrer-policy')).toBe('no-referrer');
    expect(res.headers.get('cache-control')).toBe('no-store');

    const staleRes = await getHtmlRunner(
      new Request('http://127.0.0.1:3001/sandbox/html-runner?v=stale'),
    );
    expect(staleRes.headers.get('cache-control')).toBe('no-store');

    const versionedRes = await getHtmlRunner(
      new Request(`http://127.0.0.1:3001${HTML_SANDBOX_RUNNER_URL}`),
    );
    expect(versionedRes.headers.get('cache-control')).toBe(HTML_SANDBOX_IMMUTABLE_CACHE_CONTROL);

    const body = await res.text();
    expect(body).toContain('window.self===window.top');
    expect(body).toContain('vb-sandbox-boot');
    expect(body).toContain('vb-sandbox-init');
    expect(body).toContain('vb-sandbox-render');
    expect(body).toContain('vb-sandbox-escape');
    expect(buildHtmlSandboxRunnerDocument()).toBe(body);
  });

  it('serves a deterministic hash-CSP host shell with versioned runner URL, navigation lock, and immutable caching', async () => {
    const unversionedRes = await getHtmlHost(
      new Request('http://127.0.0.1:3001/sandbox/html-host'),
    );
    expect(unversionedRes.status).toBe(200);
    expect(unversionedRes.headers.get('content-security-policy')).toBe(
      buildHtmlSandboxHostContentSecurityPolicy(),
    );
    expect(unversionedRes.headers.get('content-security-policy')).toContain(
      `script-src '${HTML_SANDBOX_HOST_SCRIPT_HASH}'`,
    );
    expect(unversionedRes.headers.get('content-security-policy')).toContain(
      `style-src '${HTML_SANDBOX_HOST_STYLE_HASH}'`,
    );
    expect(unversionedRes.headers.get('content-security-policy')).not.toContain("'unsafe-inline'");
    expect(unversionedRes.headers.get('content-security-policy')).not.toContain('nonce-');
    expect(unversionedRes.headers.get('content-security-policy')).toContain("frame-src 'self'");
    expect(unversionedRes.headers.get('x-robots-tag')).toBe('noindex, nofollow');
    expect(unversionedRes.headers.get('referrer-policy')).toBe('no-referrer');
    expect(unversionedRes.headers.get('cache-control')).toBe('no-store');

    const staleRes = await getHtmlHost(
      new Request('http://127.0.0.1:3001/sandbox/html-host?v=deadbeefdeadbeef'),
    );
    expect(staleRes.headers.get('cache-control')).toBe('no-store');

    const dupRes = await getHtmlHost(
      new Request(`http://127.0.0.1:3001${HTML_SANDBOX_HOST_URL}&v=other`),
    );
    expect(dupRes.headers.get('cache-control')).toBe('no-store');

    const hostRes = await getHtmlHost(new Request(`http://127.0.0.1:3001${HTML_SANDBOX_HOST_URL}`));
    expect(hostRes.headers.get('cache-control')).toBe(HTML_SANDBOX_IMMUTABLE_CACHE_CONTROL);

    const hostBody = await hostRes.text();
    const scriptMatch = hostBody.match(/<script>([\s\S]*?)<\/script>/);
    expect(scriptMatch).toBeTruthy();
    const styleMatch = hostBody.match(/<style>([\s\S]*?)<\/style>/);
    expect(styleMatch).toBeTruthy();
    const computedHash = `sha256-${createHash('sha256').update(scriptMatch![1], 'utf8').digest('base64')}`;
    const computedStyleHash = `sha256-${createHash('sha256').update(styleMatch![1], 'utf8').digest('base64')}`;
    expect(HTML_SANDBOX_HOST_SCRIPT_HASH).toBe(computedHash);
    expect(HTML_SANDBOX_HOST_STYLE_HASH).toBe(computedStyleHash);
    expect(hostBody).not.toContain('nonce=');
    expect(hostBody).not.toContain('setAttribute("style"');
    expect(hostBody).toContain(`var RUNNER_URL="${HTML_SANDBOX_RUNNER_URL}"`);
    expect(hostBody).toContain('sandbox","allow-scripts"');
    expect(hostBody).toContain('frame-src "+selfOrigin+RUNNER_PATH');
    expect(hostBody).toContain("frame-src 'none'");
    expect(hostBody).toContain('event.origin===selfOrigin');
    expect(buildHtmlSandboxCacheControl(HTML_SANDBOX_HOST_URL, HTML_SANDBOX_HOST_VERSION)).toBe(
      HTML_SANDBOX_IMMUTABLE_CACHE_CONTROL,
    );
    expect(buildHtmlSandboxCacheControl(HTML_SANDBOX_RUNNER_URL, HTML_SANDBOX_RUNNER_VERSION)).toBe(
      HTML_SANDBOX_IMMUTABLE_CACHE_CONTROL,
    );

    const prelude = injectSandboxPrelude('<p>Hi</p>', 'light', '0123456789abcdef');
    expect(prelude).toContain('vb-sandbox-escape');
    expect(buildHtmlSandboxHostDocument()).toBe(hostBody);
  });

  it('ignores fake head/html tags inside leading HTML comments in both prelude injector and runner document', async () => {
    const { buildHtmlSandboxRunnerDocument } = await import('../utils/htmlSandbox');
    const htmlWithComment = [
      '<!-- fake <head><title>Trap</title></head> <html> <!doctype html> -->',
      '<!doctype html>',
      '<html>',
      '<!-- second <head>trap</head> -->',
      '<head><title>Real Document</title></head>',
      '<body><div id="ok">OK</div></body>',
      '</html>',
    ].join('\n');

    const injected = injectSandboxPrelude(htmlWithComment, 'dark', '0123456789abcdef');
    const secondCommentEnd = injected.indexOf('<!-- second <head>trap</head> -->');
    const realTitleIdx = injected.indexOf('<title>Real Document</title>');
    const mountedIdx = injected.indexOf('vb-sandbox-mounted');
    expect(secondCommentEnd).toBeGreaterThan(-1);
    expect(realTitleIdx).toBeGreaterThan(secondCommentEnd);
    expect(mountedIdx).toBeGreaterThan(secondCommentEnd);
    expect(mountedIdx).toBeLessThan(realTitleIdx);

    const runnerHtml = buildHtmlSandboxRunnerDocument();
    expect(runnerHtml).toContain('vb-sandbox-measure');
    expect(runnerHtml).toContain('insertPrelude');
    const match = runnerHtml.match(
      /var insertPrelude=(function\b[\s\S]*?);window\.addEventListener\("message"/,
    );
    expect(match).toBeTruthy();
    const runnerInsertPrelude = new Function(
      'source',
      'prelude',
      `var insertPrelude=${match![1]}; return insertPrelude(source, prelude);`,
    );
    const runnerOutput = runnerInsertPrelude(htmlWithComment, '<meta name="probe" content="1">');
    expect(runnerOutput.indexOf('<meta name="probe" content="1">')).toBeGreaterThan(
      runnerOutput.indexOf('<head>'),
    );
    expect(
      runnerOutput.slice(0, runnerOutput.indexOf('-->') + 3),
    ).not.toContain('<meta name="probe" content="1">');

    const unicodeHtml =
      '<!-- İstanbul --><html><head data-city="İzmir"><title>Hi</title></head><body>Hi</body></html>';
    const unicodeInjected = injectSandboxPrelude(unicodeHtml, 'light', '0123456789abcdef');
    const headCloseMarker = '<head data-city="İzmir">';
    const afterHeadIdx = unicodeInjected.indexOf(headCloseMarker) + headCloseMarker.length;
    expect(unicodeInjected.slice(afterHeadIdx)).toMatch(
      /^<meta name="referrer" content="no-referrer"><script>[\s\S]*<\/script><title>Hi<\/title>/,
    );

    const unicodeRunnerOut = runnerInsertPrelude(unicodeHtml, '<meta name="probe" content="1">');
    expect(unicodeRunnerOut).toBe(
      '<!-- İstanbul --><html><head data-city="İzmir"><meta name="probe" content="1"><title>Hi</title></head><body>Hi</body></html>',
    );
  });

  it('injects prelude before an early script tag and gates vb-sandbox-error reporting behind reportErrors=true', async () => {
    const { buildHtmlSandboxRunnerDocument } = await import('../utils/htmlSandbox');
    const earlyScriptHtml =
      '<!doctype html><script>throw new Error("early fail");</script><html><head><title>Test</title></head><body>Hi</body></html>';

    const silentPrelude = injectSandboxPrelude(earlyScriptHtml, 'light', '0123456789abcdef');
    const runnerSilentIdx = silentPrelude.indexOf('REPORT_ERRORS=false');
    const earlyIdx1 = silentPrelude.indexOf('<script>throw new Error("early fail");</script>');
    expect(runnerSilentIdx).toBeGreaterThan(-1);
    expect(runnerSilentIdx).toBeLessThan(earlyIdx1);

    const debugPrelude = injectSandboxPrelude(earlyScriptHtml, 'dark', '0123456789abcdef', true);
    const runnerDebugIdx = debugPrelude.indexOf('REPORT_ERRORS=true');
    const earlyIdx2 = debugPrelude.indexOf('<script>throw new Error("early fail");</script>');
    expect(runnerDebugIdx).toBeGreaterThan(-1);
    expect(runnerDebugIdx).toBeLessThan(earlyIdx2);
    expect(debugPrelude).toContain('vb-sandbox-error');

    const runnerHtml = buildHtmlSandboxRunnerDocument();
    expect(runnerHtml).toContain('payload.reportErrors===true');
    const match = runnerHtml.match(
      /var insertPrelude=(function\b[\s\S]*?);window\.addEventListener\("message"/,
    );
    expect(match).toBeTruthy();
    const runnerInsertPrelude = new Function(
      'source',
      'prelude',
      `var insertPrelude=${match![1]}; return insertPrelude(source, prelude);`,
    );
    const out = runnerInsertPrelude(earlyScriptHtml, '<script>PRE()</script>');
    expect(out.indexOf('<script>PRE()</script>')).toBeLessThan(
      out.indexOf('<script>throw new Error("early fail");</script>'),
    );
  });

  it('includes layered dark theme injection, img/video-only double inversion, and safe token serialization in both prelude and runner', () => {
    const prelude = injectSandboxPrelude('<div>Demo</div>', 'dark', '0123456789abcdef', false, {
      darkAdapt: 'auto',
      tokens: {
        bg: '#0b1120',
        ink: 'red;}</style><script>alert(1)</script>',
      },
    });
    expect(prelude).toContain('var INITIAL_DARK_ADAPT="auto";');
    expect(prelude).toContain('vb-sandbox-base-theme');
    expect(prelude).toContain('vb-sandbox-dark-adapt');
    expect(prelude).toContain('vb-sandbox-adapt-state');
    expect(prelude).toContain(':not([data-vb-dark-adapt=\\"invert\\"])');
    expect(prelude).toContain('html[data-vb-dark-adapt=\\"invert\\"] img,html[data-vb-dark-adapt=\\"invert\\"] video');
    expect(prelude).not.toContain('html[data-vb-dark-adapt=\\"invert\\"] canvas');
    expect(prelude).not.toContain('html[data-vb-dark-adapt=\\"invert\\"] picture');
    expect(prelude).not.toContain('</style><script>alert(1)</script>');
    expect(prelude).toContain('\\u003c/style>\\u003cscript>alert(1)\\u003c/script>');

    const runnerHtml = buildHtmlSandboxRunnerDocument();
    expect(runnerHtml).toContain('INITIAL_DARK_ADAPT');
    expect(runnerHtml).toContain('INITIAL_TOKENS');
    expect(runnerHtml).toContain('vb-sandbox-base-theme');
    expect(runnerHtml).toContain('vb-sandbox-dark-adapt');
    expect(runnerHtml).toContain('vb-sandbox-adapt-state');
    expect(runnerHtml).toContain('html[data-vb-dark-adapt=\\\\\\"invert\\\\\\"] img');
  });

  itWithChromium(
    'mounts and resets real HtmlArticleViewer with warm immutable cache even when passive effects are delayed under strict production CSP',
    async () => {
      if (!chromiumExecutablePath) {
        throw new Error(
          'Chromium executable is required when CI=true or VANBLOG_REQUIRE_BROWSER_TESTS=1.',
        );
      }
      const websiteDir = path.resolve(__dirname, '..');
      const cssPath = path.resolve(websiteDir, 'styles/html-preview.css');
        const entrySource = `
        import React from 'react';
        import { createRoot } from 'react-dom/client';
        import HtmlArticleViewer from './components/HtmlArticleViewer/index.tsx';
        import { ThemeContext } from './utils/themeContext';

        const artworkHtml = [
          '<!doctype html><html><body>',
          '<button id="act" onclick="window.__clicks=(window.__clicks||0)+1;document.getElementById(\\'state\\').textContent=\\'clicked:\\'+window.__clicks;">Run</button>',
          '<div id="state">init</div>',
          '<script>',
          'window.__scriptRan=true;',
          'window.__origin=window.origin;',
          'try{void window.parent.document;window.__parentDomBlocked=false;}catch(_){window.__parentDomBlocked=true;}',
          'try{void document.cookie;window.__cookieBlocked=false;}catch(_){window.__cookieBlocked=true;}',
          'document.getElementById("state").textContent="script-ok";',
          '</script>',
          '</body></html>',
        ].join('');

        createRoot(document.getElementById('app')).render(
          React.createElement(
            ThemeContext.Provider,
            { value: { theme: 'light', setTheme: () => {} } },
            React.createElement(HtmlArticleViewer, { html: artworkHtml, title: 'Warm Viewer' }),
          ),
        );
      `;

      const preScript = `
        const origAdd = window.addEventListener.bind(window);
        window.__bootAt = null;
        window.__listenerAt = null;
        window.__commitAt = null;
        origAdd('message', (ev) => {
          if (ev.data && ev.data.type === 'vb-sandbox-boot' && window.__bootAt === null) {
            window.__bootAt = performance.now();
          }
        });
        window.addEventListener = function(type, fn, opts) {
          if (type === 'message' && window.__listenerAt === null) {
            window.__listenerAt = performance.now();
          }
          return origAdd(type, fn, opts);
        };
        const chunkMs = Number(new URLSearchParams(window.location.search).get('chunks') || '0');
        let windowEnd = 0;
        let delayDone = chunkMs <= 0;
        // Yield between short chunks on React Scheduler's MessageChannel so cached iframe postMessage
        // dispatches before passive effects flush, reproducing the real warm-cache race.
        const OrigMC = window.MessageChannel;
        let patchedScheduler = false;
        window.MessageChannel = class extends OrigMC {
          constructor() {
            super();
            if (!patchedScheduler) {
              patchedScheduler = true;
              const origPost = this.port2.postMessage.bind(this.port2);
              this.port2.postMessage = (msg, transfer) => {
                if (delayDone || !document.querySelector('iframe.vb-html-preview-iframe')) {
                  origPost(msg, transfer);
                  return;
                }
                if (!windowEnd) {
                  window.__commitAt = performance.now();
                  windowEnd = window.__commitAt + chunkMs;
                }
                const step = () => {
                  if (performance.now() >= windowEnd) {
                    delayDone = true;
                    origPost(msg, transfer);
                    return;
                  }
                  const sliceStart = performance.now();
                  while (performance.now() - sliceStart < 10) {
                    // Simulate a short high-priority frame slice, then yield to the event loop.
                  }
                  setTimeout(step, 0);
                };
                setTimeout(step, 0);
              };
            }
          }
        };
      `;

      const built = await esbuild.build({
        stdin: {
          contents: entrySource,
          resolveDir: websiteDir,
          sourcefile: 'viewer-entry.js',
          loader: 'jsx',
        },
        bundle: true,
        write: false,
        format: 'esm',
        platform: 'browser',
        target: ['es2022'],
        define: {
          'process.env.NODE_ENV': '"production"',
        },
        plugins: [
          {
            name: 'stub-css',
            setup(build: any) {
              build.onLoad({ filter: /\.css$/ }, () => ({ contents: '', loader: 'js' }));
            },
          },
        ],
      });
      const bundleJs = built.outputFiles[0].text;
      const nonce = 'YWJjZGVmMDEyMzQ1Njc4OQ==';
      const websiteCsp = buildContentSecurityPolicy(nonce, false);

      const counts = { host: 0, runner: 0 };
      const cacheHeaders: string[] = [];

      const sendRouteResponse = async (routeRes: Response, res: http.ServerResponse) => {
        const headers: Record<string, string> = {};
        routeRes.headers.forEach((value, key) => {
          headers[key] = value;
        });
        res.writeHead(routeRes.status, headers);
        res.end(await routeRes.text());
      };

      const server = http.createServer(async (req, res) => {
        const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
        if (reqUrl.pathname === HTML_SANDBOX_HOST_PATH) {
          counts.host += 1;
          const routeRes = await getHtmlHost(new Request(`http://127.0.0.1${req.url}`));
          cacheHeaders.push(`host:${routeRes.headers.get('cache-control')}`);
          await sendRouteResponse(routeRes, res);
          return;
        }
        if (reqUrl.pathname === HTML_SANDBOX_RUNNER_PATH) {
          counts.runner += 1;
          const routeRes = await getHtmlRunner(new Request(`http://127.0.0.1${req.url}`));
          cacheHeaders.push(`runner:${routeRes.headers.get('cache-control')}`);
          await sendRouteResponse(routeRes, res);
          return;
        }
        if (reqUrl.pathname === '/pre.js') {
          res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' });
          res.end(preScript);
          return;
        }
        if (reqUrl.pathname === '/viewer.js') {
          res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' });
          res.end(bundleJs);
          return;
        }
        if (reqUrl.pathname === '/html-preview.css') {
          res.writeHead(200, { 'Content-Type': 'text/css; charset=utf-8' });
          res.end(fs.readFileSync(cssPath));
          return;
        }
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Content-Security-Policy': websiteCsp,
        });
        res.end(
          `<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="/html-preview.css"></head><body><div id="app"></div><script nonce="${nonce}" src="/pre.js"></script><script type="module" nonce="${nonce}" src="/viewer.js"></script></body></html>`,
        );
      });

      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      const address = server.address();
      const baseUrl = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;
      const browser = await chromium.launch({ executablePath: chromiumExecutablePath });
      try {
        const context = await browser.newContext();
        const page = await context.newPage();
        await context.addCookies([
          { name: 'vanblog_token', value: 'secret-session', url: baseUrl },
        ]);
        const consoleErrors: string[] = [];
        page.on('console', (msg) => {
          if (msg.type() === 'error') consoleErrors.push(msg.text());
        });

        const pollUntil = async (check: () => Promise<boolean>, label: string, timeoutMs = 5000) => {
          const deadline = Date.now() + timeoutMs;
          while (Date.now() < deadline) {
            if (await check()) return;
            await page.waitForTimeout(25);
          }
          throw new Error(`Timed out waiting for: ${label}`);
        };

        const verifyViewerReady = async (label: string) => {
          await pollUntil(
            () =>
              page.evaluate(() => {
                const loadingEl = document.querySelector('.vb-html-preview-loading') as HTMLElement | null;
                const iframe = document.querySelector('iframe.vb-html-preview-iframe') as HTMLIFrameElement | null;
                const inner = iframe?.contentDocument?.querySelector('iframe[sandbox="allow-scripts"]');
                return Boolean(loadingEl && loadingEl.hidden && inner);
              }),
            `${label} viewer ready and loading hidden`,
          );
          const hostHandle = await page.$('iframe.vb-html-preview-iframe');
          const hostFrame = await hostHandle!.contentFrame();
          const innerHandle = await hostFrame!.$('iframe[sandbox="allow-scripts"]');
          const inner = (await innerHandle!.contentFrame())!;
          await pollUntil(
            () => inner.evaluate(() => (window as any).__scriptRan === true),
            `${label} inline script executed`,
          );
          const state = await inner.evaluate(() => ({
            origin: window.origin,
            parentDomBlocked: (window as any).__parentDomBlocked,
            cookieBlocked: (window as any).__cookieBlocked,
            status: document.getElementById('state')?.textContent,
          }));
          expect(state).toEqual({
            origin: 'null',
            parentDomBlocked: true,
            cookieBlocked: true,
            status: 'script-ok',
          });
          await inner.click('#act');
          await pollUntil(
            () => inner.evaluate(() => document.getElementById('state')?.textContent === 'clicked:1'),
            `${label} inline onclick executed`,
          );
        };

        // Cold load warms both immutable versioned sandbox documents.
        await page.goto(`${baseUrl}/viewer`);
        await verifyViewerReady('cold');
        expect(counts).toEqual({ host: 1, runner: 1 });
        expect(cacheHeaders).toEqual([
          `host:${HTML_SANDBOX_IMMUTABLE_CACHE_CONTROL}`,
          `runner:${HTML_SANDBOX_IMMUTABLE_CACHE_CONTROL}`,
        ]);
        expect(consoleErrors).toEqual([]);

        // Warm cached load with yielding chunked slices delaying passive effects ~350ms while
        // keeping the event loop open so an early vb-sandbox-boot would actually dispatch.
        await page.goto(`${baseUrl}/viewer?chunks=350`);
        await verifyViewerReady('warm-chunked');
        const warmTiming = await page.evaluate(() => ({
          commitAt: (window as any).__commitAt as number | null,
          listenerAt: (window as any).__listenerAt as number | null,
          bootAt: (window as any).__bootAt as number | null,
        }));
        expect(
          warmTiming.commitAt,
          'React Scheduler MessageChannel hook did not capture commitAt; update the scheduler delay test hook',
        ).not.toBeNull();
        expect(warmTiming.listenerAt).not.toBeNull();
        expect(warmTiming.bootAt).not.toBeNull();
        expect(warmTiming.listenerAt! - warmTiming.commitAt!).toBeGreaterThanOrEqual(300);
        expect(warmTiming.bootAt!).toBeGreaterThanOrEqual(warmTiming.listenerAt!);
        expect(counts).toEqual({ host: 1, runner: 1 });
        expect(consoleErrors).toEqual([]);

        // Clicking Reset must mount a fresh cached iframe with zero extra HTTP requests.
        const iframeBeforeReset = await page.$('iframe.vb-html-preview-iframe');
        await page.click('button[data-vb-action="reset"]');
        await pollUntil(
          () =>
            page.evaluate(
              (prev) => {
                const cur = document.querySelector('iframe.vb-html-preview-iframe');
                return Boolean(cur && cur !== prev);
              },
              iframeBeforeReset!,
            ),
          'reset replaced iframe element',
        );
        await verifyViewerReady('warm-reset');
        expect(counts).toEqual({ host: 1, runner: 1 });
        expect(consoleErrors).toEqual([]);

        // Duplicate vb-sandbox-boot for the same mountVersion must close the old livePort and
        // show the loading indicator again until vb-sandbox-mounted arrives.
        const dupContext = await browser.newContext();
        const dupPage = await dupContext.newPage();
        await dupContext.route(`**${HTML_SANDBOX_HOST_PATH}*`, async (route) => {
          await route.fulfill({
            status: 200,
            contentType: 'text/html; charset=utf-8',
            body: `<!doctype html><html><body><script>
              let activeToken = '';
              let oldLivePort = null;
              let newLivePort = null;
              let bootCount = 0;
              window.addEventListener('message', (event) => {
                const data = event.data;
                if (!data || typeof data !== 'object') return;
                if (data.type === 'vb-sandbox-init' && event.ports[0]) {
                  const port = event.ports[0];
                  port.onmessage = (msgEv) => {
                    if (msgEv.data && msgEv.data.type === 'vb-sandbox-render') {
                      activeToken = msgEv.data.token;
                      window.parent.postMessage({ type: 'vb-sandbox-mounted', token: activeToken }, window.location.origin);
                    }
                  };
                  return;
                }
                if (data.type === 'vb-sandbox-live-init' && event.ports[0]) {
                  if (bootCount === 0) {
                    oldLivePort = event.ports[0];
                    bootCount = 1;
                    oldLivePort.postMessage({ type: 'vb-sandbox-height', height: 420 });
                  } else {
                    newLivePort = event.ports[0];
                    newLivePort.postMessage({ type: 'vb-sandbox-height', height: 610 });
                  }
                }
                if (data.type === 'vb-test-dup-boot') {
                  window.parent.postMessage({ type: 'vb-sandbox-boot' }, window.location.origin);
                }
                if (data.type === 'vb-test-old-port-height' && oldLivePort) {
                  oldLivePort.postMessage({ type: 'vb-sandbox-height', height: 900 });
                }
              });
              window.parent.postMessage({ type: 'vb-sandbox-boot' }, window.location.origin);
            </script></body></html>`,
          });
        });
        try {
          await dupPage.goto(`${baseUrl}/viewer`);
          await pollUntil(
            () =>
              dupPage.evaluate(() => {
                const loadingEl = document.querySelector('.vb-html-preview-loading') as HTMLElement | null;
                const stageEl = document.querySelector('.vb-html-preview-stage') as HTMLElement | null;
                return Boolean(loadingEl?.hidden && stageEl?.style.height === '420px');
              }),
            'dup-boot initial mount at 420px',
          );
          await dupPage.evaluate(() => {
            const iframe = document.querySelector('iframe.vb-html-preview-iframe') as HTMLIFrameElement;
            iframe.contentWindow!.postMessage({ type: 'vb-test-dup-boot' }, window.location.origin);
          });
          await pollUntil(
            () =>
              dupPage.evaluate(() => {
                const loadingEl = document.querySelector('.vb-html-preview-loading') as HTMLElement | null;
                const stageEl = document.querySelector('.vb-html-preview-stage') as HTMLElement | null;
                return Boolean(loadingEl?.hidden && stageEl?.style.height === '610px');
              }),
            'dup-boot remount at 610px',
          );
          await dupPage.evaluate(() => {
            const iframe = document.querySelector('iframe.vb-html-preview-iframe') as HTMLIFrameElement;
            iframe.contentWindow!.postMessage({ type: 'vb-test-old-port-height' }, window.location.origin);
          });
          await dupPage.waitForTimeout(50);
          const stageHeight = await dupPage.evaluate(
            () => (document.querySelector('.vb-html-preview-stage') as HTMLElement | null)?.style.height,
          );
          expect(stageHeight).toBe('610px');
        } finally {
          await dupContext.close();
        }
      } finally {
        await browser.close();
        server.close();
      }
    },
    30000,
  );
});
