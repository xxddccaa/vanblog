import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const currentFile = fileURLToPath(import.meta.url);
const repoRoot = path.resolve(path.dirname(currentFile), '..', '..');
const adminRequire = createRequire(path.join(repoRoot, 'packages', 'admin', 'package.json'));

function loadPlaywright() {
  const { chromium } = adminRequire('@playwright/test');
  const { resolveChromiumExecutablePath } = adminRequire('./tests/admin-layout-regression.cjs');
  return { chromium, resolveChromiumExecutablePath };
}

function normalizeBaseUrl(rawUrl) {
  return String(rawUrl || 'http://127.0.0.1:18080').replace(/\/+$/, '');
}

async function fetchRaw(url, options = {}) {
  const response = await fetch(url, options);
  const text = await response.text();
  return { status: response.status, headers: response.headers, text };
}

async function findFirstArticlePath(page, explicitPath) {
  if (explicitPath) {
    return explicitPath.startsWith('/') ? explicitPath : `/post/${explicitPath}`;
  }
  const href = await page.evaluate(() => {
    const link = document.querySelector('a[href^="/post/"]');
    return link ? link.getAttribute('href') : null;
  });
  return href || null;
}

/**
 * Execute an end-to-end Chromium browser verification pass covering:
 * 1. Home page load and theme light/dark toggle persistence.
 * 2. Search modal open, typing, and keyboard navigation.
 * 3. Public crawl/AI endpoints (/robots.txt, /llms.txt, /post/:id.md).
 * 4. Article detail render, Copy-as-Markdown button, and comment toolbar/draft/preview.
 * 5. /admin subpath redirect, login page asset integrity, and optional admin login flow.
 */
export async function runBlogBrowserE2E(options = {}) {
  const baseUrl = normalizeBaseUrl(options.baseUrl ?? process.env.VANBLOG_E2E_BASE_URL);
  const adminUsername = options.adminUsername ?? process.env.VANBLOG_E2E_ADMIN_USER ?? '';
  const adminPassword = options.adminPassword ?? process.env.VANBLOG_E2E_ADMIN_PASS ?? '';
  const expectSubpathRedirect = options.expectSubpathRedirect ?? true;
  const timeoutMs = Number(options.timeoutMs || 30_000);

  const { chromium, resolveChromiumExecutablePath } = loadPlaywright();
  const executablePath = resolveChromiumExecutablePath(chromium);

  // Check /robots.txt and /llms.txt directly over HTTP first.
  const robotsRes = await fetchRaw(`${baseUrl}/robots.txt`);
  assert.equal(robotsRes.status, 200, `GET /robots.txt should return 200, got ${robotsRes.status}`);
  assert.match(
    robotsRes.headers.get('content-type') || '',
    /text\/plain/i,
    'GET /robots.txt should return text/plain',
  );
  assert.match(robotsRes.text, /User-agent:/i, '/robots.txt should declare User-agent rules');

  const llmsRes = await fetchRaw(`${baseUrl}/llms.txt`);
  assert.equal(llmsRes.status, 200, `GET /llms.txt should return 200, got ${llmsRes.status}`);
  assert.match(
    llmsRes.headers.get('content-type') || '',
    /text\/plain/i,
    'GET /llms.txt should return text/plain',
  );
  assert.match(llmsRes.text, /^#\s+/m, '/llms.txt should render a top-level Markdown heading');

  if (expectSubpathRedirect) {
    const adminRedirect = await fetchRaw(`${baseUrl}/admin`, { redirect: 'manual' });
    assert.equal(
      adminRedirect.status,
      308,
      `GET /admin should return 308 redirect to /admin/, got ${adminRedirect.status}`,
    );
    assert.equal(
      adminRedirect.headers.get('location'),
      '/admin/',
      'GET /admin should redirect to /admin/',
    );
  }

  const browser = await chromium.launch({
    headless: true,
    ...(executablePath ? { executablePath } : {}),
  });

  const pageErrors = [];
  const serverErrors = [];
  const brokenAdminAssets = [];

  try {
    const context = await browser.newContext({
      viewport: { width: 1280, height: 800 },
    });
    const page = await context.newPage();
    page.setDefaultTimeout(timeoutMs);

    // Install a deterministic clipboard stub so Copy-as-Markdown works even on plain HTTP origins.
    await page.addInitScript(() => {
      window.__vbCopiedText = '';
      try {
        Object.defineProperty(navigator, 'clipboard', {
          configurable: true,
          value: {
            writeText: async (text) => {
              window.__vbCopiedText = String(text ?? '');
            },
            readText: async () => window.__vbCopiedText,
          },
        });
      } catch {
        // Ignore if the runtime already exposes a non-configurable clipboard.
      }
    });

    page.on('pageerror', (err) => {
      pageErrors.push(err?.message || String(err));
    });
    page.on('response', (res) => {
      const status = res.status();
      const url = res.url();
      if (status >= 500) {
        serverErrors.push(`${status} ${url}`);
      }
      if (url.includes('/admin/') && status >= 400 && !url.includes('/api/')) {
        brokenAdminAssets.push(`${status} ${url}`);
      }
    });

    // 1. Home page load + theme toggle
    await page.goto(`${baseUrl}/`, { waitUntil: 'networkidle' });
    const homeTitle = await page.title();
    assert.ok(homeTitle.length > 0, 'Home page should have a non-empty document title');

    const themeButton = page
      .locator('button[aria-label="切换到暗色模式"], button[aria-label="切换到亮色模式"]')
      .first();
    if ((await themeButton.count()) > 0) {
      const beforeDark = await page.evaluate(() =>
        document.documentElement.classList.contains('dark'),
      );
      await themeButton.click();
      await page.waitForFunction(
        (expected) => document.documentElement.classList.contains('dark') === expected,
        !beforeDark,
      );
      const storedTheme = await page.evaluate(() => window.localStorage.getItem('theme'));
      assert.equal(
        storedTheme,
        beforeDark ? 'light' : 'dark',
        'Theme toggle should persist the new theme mode in localStorage',
      );
    }

    // 2. Search dialog open + keyboard navigation
    const searchTrigger = page.locator('button[title="搜索"]').first();
    if ((await searchTrigger.count()) > 0) {
      await searchTrigger.click();
      const dialog = page.locator('[role="dialog"]').first();
      await dialog.waitFor({ state: 'visible' });
      const searchInput = dialog.locator('input').first();
      await searchInput.fill(options.searchQuery || options.articleTitle || 'test');
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('Escape');
      await dialog.waitFor({ state: 'hidden' });
    }

    // 3. Article detail + raw .md endpoint + Copy-as-Markdown + comment toolbar/draft/preview
    const resolvedArticlePath = await findFirstArticlePath(page, options.articlePath);
    assert.ok(
      resolvedArticlePath,
      'Expected at least one article link on the home page (or pass options.articlePath)',
    );

    const mdPath = resolvedArticlePath.endsWith('.md')
      ? resolvedArticlePath
      : `${resolvedArticlePath.replace(/\/+$/, '')}.md`;
    const mdRes = await fetchRaw(`${baseUrl}${mdPath}`);
    assert.equal(mdRes.status, 200, `GET ${mdPath} should return 200, got ${mdRes.status}`);
    assert.match(
      mdRes.headers.get('content-type') || '',
      /text\/markdown|text\/plain/i,
      `GET ${mdPath} should return markdown content-type`,
    );
    assert.ok(mdRes.text.trim().length > 0, `GET ${mdPath} should return non-empty markdown`);

    await page.goto(`${baseUrl}${resolvedArticlePath}`, { waitUntil: 'networkidle' });
    if (options.articleTitle) {
      const bodyText = await page.locator('body').innerText();
      assert.ok(
        bodyText.includes(options.articleTitle),
        `Article page should display title "${options.articleTitle}"`,
      );
    }

    const copyMdButton = page.locator('[data-testid="copy-markdown-btn"]').first();
    if ((await copyMdButton.count()) > 0) {
      await copyMdButton.click();
      await page.waitForFunction(
        () => Boolean(window.__vbCopiedText && window.__vbCopiedText.trim().length > 0),
      );
      const copied = await page.evaluate(() => window.__vbCopiedText);
      assert.ok(copied.length > 0, 'Copy-as-Markdown should write article markdown to clipboard');
    }

    const commentTextarea = page.locator('textarea[name="content"]').first();
    if ((await commentTextarea.count()) > 0) {
      await commentTextarea.scrollIntoViewIfNeeded();
      const boldButton = page.locator('button[aria-label="加粗"]').first();
      if ((await boldButton.count()) > 0) {
        await boldButton.click();
        const inserted = await commentTextarea.inputValue();
        assert.match(
          inserted,
          /\*\*.*\*\*/,
          'Clicking the Bold toolbar button should insert bold Markdown syntax',
        );
        const savedDraftKeys = await page.evaluate(() =>
          Object.keys(window.localStorage).filter((key) =>
            key.startsWith('vb-comment-draft:'),
          ),
        );
        assert.ok(
          savedDraftKeys.length > 0,
          'Editing a comment should persist a draft entry in localStorage',
        );

        const previewTab = page.locator('[role="tab"]', { hasText: '预览' }).first();
        if ((await previewTab.count()) > 0) {
          await previewTab.click();
          await page
            .locator('[role="tabpanel"]:not([hidden]) strong')
            .first()
            .waitFor({ state: 'visible' });
        }
      }
    }

    // 4. Admin login route + optional authenticated navigation
    await page.goto(`${baseUrl}/admin/user/login`, { waitUntil: 'networkidle' });
    const usernameInput = page.locator('input[placeholder="用户名"]').first();
    await usernameInput.waitFor({ state: 'visible' });
    const passwordInput = page.locator('input[placeholder="密码"]').first();
    await passwordInput.waitFor({ state: 'visible' });

    if (adminUsername && adminPassword) {
      await usernameInput.fill(adminUsername);
      await passwordInput.fill(adminPassword);
      await page.locator('button[type="submit"]').first().click();
      await page.waitForFunction(
        () => !window.location.pathname.includes('/user/login'),
        undefined,
        { timeout: timeoutMs },
      );

      await page.goto(`${baseUrl}/admin/article`, { waitUntil: 'networkidle' });
      const adminBody = await page.locator('body').innerText();
      assert.ok(
        !adminBody.includes('Something went wrong.'),
        'Admin article page should not hit an error boundary',
      );
    }

    assert.deepEqual(pageErrors, [], `Uncaught browser page errors: ${pageErrors.join(' | ')}`);
    assert.deepEqual(serverErrors, [], `Unexpected 5xx responses: ${serverErrors.join(' | ')}`);
    assert.deepEqual(
      brokenAdminAssets,
      [],
      `Broken /admin static assets: ${brokenAdminAssets.join(' | ')}`,
    );

    return {
      ok: true,
      baseUrl,
      articlePath: resolvedArticlePath,
      checkedAdminLogin: Boolean(adminUsername && adminPassword),
    };
  } finally {
    await browser.close();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === currentFile) {
  runBlogBrowserE2E()
    .then((result) => {
      console.log(
        `[playwright-e2e] PASS baseUrl=${result.baseUrl} article=${result.articlePath} adminLogin=${result.checkedAdminLogin}`,
      );
    })
    .catch((error) => {
      console.error('[playwright-e2e] FAIL', error);
      process.exit(1);
    });
}
