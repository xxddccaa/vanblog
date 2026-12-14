import { describe, expect, it } from 'vitest';
import {
  buildHtmlSandboxContentSecurityPolicy,
  buildHtmlSandboxRunnerDocument,
  injectSandboxPrelude,
} from '../utils/htmlSandbox';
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

  it('serves a self-guarding runner route with strict CSP and noindex headers', async () => {
    const res = await getHtmlRunner();
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('text/html; charset=utf-8');
    expect(res.headers.get('content-security-policy')).toBe(
      buildHtmlSandboxContentSecurityPolicy(),
    );
    expect(res.headers.get('x-robots-tag')).toBe('noindex, nofollow');
    expect(res.headers.get('referrer-policy')).toBe('no-referrer');
    expect(res.headers.get('cache-control')).toBe('no-store');

    const body = await res.text();
    expect(body).toContain('window.self===window.top');
    expect(body).toContain('vb-sandbox-boot');
    expect(body).toContain('vb-sandbox-init');
    expect(body).toContain('vb-sandbox-render');
    expect(buildHtmlSandboxRunnerDocument()).toBe(body);
  });
});
