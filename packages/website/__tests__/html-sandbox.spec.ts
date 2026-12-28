import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  HTML_SANDBOX_HOST_SCRIPT_HASH,
  HTML_SANDBOX_HOST_URL,
  HTML_SANDBOX_HOST_VERSION,
  HTML_SANDBOX_IMMUTABLE_CACHE_CONTROL,
  HTML_SANDBOX_RUNNER_URL,
  HTML_SANDBOX_RUNNER_VERSION,
  buildHtmlSandboxCacheControl,
  buildHtmlSandboxContentSecurityPolicy,
  buildHtmlSandboxHostContentSecurityPolicy,
  buildHtmlSandboxHostDocument,
  buildHtmlSandboxRunnerDocument,
  injectSandboxPrelude,
  sanitizeSandboxNonce,
} from '../utils/htmlSandbox';
import { GET as getHtmlHost } from '../app/sandbox/html-host/route';
import { GET as getHtmlRunner } from '../app/sandbox/html-runner/route';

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
    const computedHash = `sha256-${createHash('sha256').update(scriptMatch![1], 'utf8').digest('base64')}`;
    expect(HTML_SANDBOX_HOST_SCRIPT_HASH).toBe(computedHash);
    expect(hostBody).not.toContain('nonce=');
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

    const badNonce = sanitizeSandboxNonce('bad\r\nContent-Security-Policy: script-src *');
    expect(badNonce).not.toContain('Content-Security-Policy');
    expect(badNonce).toMatch(/^[A-Za-z0-9+/=_-]{16,128}$/);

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
    const match = runnerHtml.match(/function isBoundary[\s\S]*?return "<!doctype html>[\s\S]*?\}/);
    expect(match).toBeTruthy();
    const runnerInsertPrelude = new Function(
      'source',
      'prelude',
      `${match![0]}; return insertPrelude(source, prelude);`,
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
    const match = runnerHtml.match(/function isBoundary[\s\S]*?return "<!doctype html>[\s\S]*?\}/);
    const runnerInsertPrelude = new Function(
      'source',
      'prelude',
      `${match![0]}; return insertPrelude(source, prelude);`,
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
});
