import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '..');
const seedScript = path.join(repoRoot, 'scripts/seed-dev-data.mjs');
const zhFixturePath = path.join(repoRoot, 'scripts/seed-dev-data.zh.json');

test('seed-dev-data paginates beyond page 1 when articles, drafts, and moments exceed 100 entries', async () => {
  const zhFixture = JSON.parse(fs.readFileSync(zhFixturePath, 'utf8'));

  // Reconstruct the exact existing articles/drafts/moments pushed onto page 2 by >100 earlier rows.
  const seededArticlesPage2 = [
    { id: 101, pathname: 'vanblog-architecture-overview', title: 'VanBlog Architecture & Service Topology Overview' },
    { id: 102, pathname: 'markdown-rendering-showcase', title: 'Markdown Rendering Showcase: Mermaid, KaTeX, and Code Blocks' },
    { id: 103, pathname: 'postgres-redis-cache-consistency', title: 'Cache Consistency Between PostgreSQL and Redis' },
    { id: 104, pathname: 'nextjs-isr-csp-notes', title: 'Next.js App Router Revalidation & CSP Notes' },
    { id: 105, pathname: 'split-compose-vs-all-in-one', title: 'Comparing Split Compose and Single-Container Deployment' },
    { id: 106, pathname: 'keeping-local-dev-loops-fast', title: 'Weekend Notes: Keeping Local Dev Loops Fast' },
    { id: 107, pathname: 'sample-hidden-article', title: '[Sample] Hidden Article Visibility Check' },
    { id: 108, pathname: 'sample-private-article', title: '[Sample] Password-Protected Article Check' },
    ...zhFixture.articles.map((a, idx) => ({
      id: 109 + idx,
      pathname: a.pathname,
      title: a.title,
    })),
  ];
  const allArticles = [
    ...Array.from({ length: 100 }, (_, i) => ({
      id: i + 1,
      pathname: `filler-${i + 1}`,
      title: `Filler Article ${i + 1}`,
    })),
    ...seededArticlesPage2,
  ];

  const seededDraftsPage2 = [
    { id: 201, title: 'Draft: Benchmark Notes on ISR Revalidation' },
    { id: 202, title: 'Draft: Theme Typography Polish Checklist' },
    ...zhFixture.drafts.map((d, idx) => ({
      id: 203 + idx,
      title: d.title,
    })),
  ];
  const allDrafts = [
    ...Array.from({ length: 100 }, (_, i) => ({
      id: i + 1,
      title: `Filler Draft ${i + 1}`,
    })),
    ...seededDraftsPage2,
  ];

  const seededMomentsPage2 = [
    {
      id: 301,
      content:
        'Switched local development to native watch processes — frontend and API edits now reflect in seconds.',
    },
    {
      id: 302,
      content: 'Tested Mermaid flowcharts and KaTeX math blocks across both light and dark Markdown themes.',
    },
    {
      id: 303,
      content: 'Verified native comment threading, likes, and moderation settings on article and about pages.',
    },
    {
      id: 304,
      content: 'Populated sample posts, categories, friend links, and navigation tools for local UI review.',
    },
    ...zhFixture.moments.map((m, idx) => ({
      id: 305 + idx,
      content: m.content,
    })),
  ];
  const allMoments = [
    ...Array.from({ length: 100 }, (_, i) => ({
      id: i + 1,
      content: `Filler Moment ${i + 1}`,
    })),
    ...seededMomentsPage2,
  ];

  const requestedPages = { article: [], draft: [], moment: [], series: [] };
  const unexpectedCreates = [];

  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const json = (statusCode, payload) => {
      res.writeHead(statusCode, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ statusCode, data: payload }));
    };

    if (req.method === 'GET' && url.pathname === '/api/admin/init/check') {
      return json(200, { initialized: true });
    }
    if (req.method === 'GET' && url.pathname === '/api/admin/auth/debug-token') {
      return json(200, { token: 'seed-test-jwt' });
    }
    if (req.method === 'GET' && url.pathname === '/api/admin/meta/site') {
      return json(200, {
        author: 'VanBlog',
        authorLogo: '/logo.svg',
        siteName: 'VanBlog Dev',
        favicon: '/logo.svg',
      });
    }
    if (req.method === 'GET' && url.pathname === '/api/admin/meta/about') {
      return json(200, { content: 'Existing about page' });
    }
    if (req.method === 'GET' && url.pathname === '/api/admin/category/all') {
      const publicCategories = ['Architecture', 'Frontend', 'Backend', 'Notes', ...zhFixture.categories];
      const privateCategories = zhFixture.privateCategories || [];
      if (url.searchParams.get('detail') === 'true') {
        return json(200, [
          ...publicCategories.map((name) => ({ name, private: false })),
          ...privateCategories.map((c) => ({ name: c.name, private: true })),
        ]);
      }
      return json(200, [...publicCategories, ...privateCategories.map((c) => c.name)]);
    }
    if (req.method === 'GET' && url.pathname === '/api/admin/article') {
      const page = Number(url.searchParams.get('page') || 1);
      const pageSize = Number(url.searchParams.get('pageSize') || 100);
      requestedPages.article.push(page);
      return json(200, {
        total: allArticles.length,
        articles: allArticles.slice((page - 1) * pageSize, page * pageSize),
      });
    }
    if (req.method === 'GET' && url.pathname === '/api/admin/draft') {
      const page = Number(url.searchParams.get('page') || 1);
      const pageSize = Number(url.searchParams.get('pageSize') || 100);
      requestedPages.draft.push(page);
      return json(200, {
        total: allDrafts.length,
        drafts: allDrafts.slice((page - 1) * pageSize, page * pageSize),
      });
    }
    if (req.method === 'GET' && url.pathname === '/api/admin/moment') {
      const page = Number(url.searchParams.get('page') || 1);
      const pageSize = Number(url.searchParams.get('pageSize') || 100);
      requestedPages.moment.push(page);
      return json(200, {
        total: allMoments.length,
        moments: allMoments.slice((page - 1) * pageSize, page * pageSize),
      });
    }
    if (req.method === 'GET' && url.pathname === '/api/admin/series') {
      const page = Number(url.searchParams.get('page') || 1);
      const pageSize = Number(url.searchParams.get('pageSize') || 100);
      requestedPages.series.push(page);
      const items = (zhFixture.series || []).map((s, idx) => ({
        id: idx + 1,
        slug: s.slug,
        title: s.title,
        description: s.description,
        status: s.status || 'published',
        version: 1,
        itemCount: (s.itemPathnames || []).length,
      }));
      return json(200, {
        total: items.length,
        items: items.slice((page - 1) * pageSize, page * pageSize),
      });
    }
    if (
      (req.method === 'POST' &&
        [
          '/api/admin/category',
          '/api/admin/article',
          '/api/admin/draft',
          '/api/admin/moment',
          '/api/admin/series',
        ].includes(url.pathname)) ||
      (req.method === 'PUT' && /^\/api\/admin\/category\/.+$/.test(url.pathname)) ||
      (req.method === 'POST' && /^\/api\/public\/article\/\d+\/reactions$/.test(url.pathname))
    ) {
      unexpectedCreates.push(url.pathname);
      return json(400, { message: `Duplicate create on ${url.pathname}` });
    }
    if (/^\/api\/public\/article\/\d+\/reactions$/.test(url.pathname) && req.method === 'GET') {
      res.setHeader(
        'set-cookie',
        'vanblog_reaction_uid=v1.dummyToken123456789012345678901234567890123.dummySig1234567890123456789012345678901234; Path=/api/public/article/; HttpOnly',
      );
      return json(200, {
        counts: { like: 1, fire: 0, idea: 0, celebrate: 0 },
        mine: [],
      });
    }
    if (req.method === 'GET' && url.pathname === '/api/admin/meta/link') {
      return json(200, [
        { name: 'VanBlog Docs', url: 'https://vanblog.mereith.com' },
        { name: 'Dev Tools Hub', url: 'http://127.0.0.1:18080/nav' },
        { name: 'API Swagger', url: 'http://127.0.0.1:18080/swagger' },
        ...zhFixture.links,
      ]);
    }
    if (req.method === 'GET' && url.pathname === '/api/admin/meta/social') {
      return json(200, [{ type: 'github' }, { type: 'email' }]);
    }
    if (req.method === 'GET' && url.pathname === '/api/admin/nav-category') {
      return json(200, [
        { _id: 'nc1', name: 'Developer Docs' },
        { _id: 'nc2', name: 'Local Endpoints' },
        ...zhFixture.navCategories.map((c, idx) => ({ _id: `ncz${idx}`, name: c.name })),
      ]);
    }
    if (req.method === 'GET' && url.pathname === '/api/admin/nav-tool') {
      return json(200, [
        { categoryId: 'nc1', name: 'Next.js Documentation' },
        { categoryId: 'nc1', name: 'NestJS Documentation' },
        { categoryId: 'nc2', name: 'Admin Dashboard' },
        { categoryId: 'nc2', name: 'RSS Feed' },
        ...zhFixture.navTools.map((t) => {
          const catIdx = zhFixture.navCategories.findIndex((c) => c.name === t.categoryName);
          return { categoryId: `ncz${catIdx}`, name: t.name };
        }),
      ]);
    }
    if (req.method === 'GET' && url.pathname === '/api/public/comment') {
      return json(200, { count: 1, data: [] });
    }
    return json(404, { message: `Unhandled ${req.method} ${url.pathname}` });
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();

  try {
    await execFileAsync('node', [seedScript], {
      env: {
        ...process.env,
        VANBLOG_SEED_BASE_URL: `http://127.0.0.1:${port}`,
        VANBLOG_SEED_DEBUG_TOKEN: 'dummy-debug-token',
      },
      encoding: 'utf8',
    });

    assert.deepEqual(requestedPages.article, [1, 2]);
    assert.deepEqual(requestedPages.draft, [1, 2]);
    assert.deepEqual(requestedPages.moment, [1, 2]);
    assert.deepEqual(requestedPages.series, [1]);
    assert.deepEqual(unexpectedCreates, []);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
