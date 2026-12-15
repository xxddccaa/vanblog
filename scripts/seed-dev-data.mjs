#!/usr/bin/env node
// Idempotent sample-data seeder for a local VanBlog dev stack.
//
// Usage:
//   node scripts/seed-dev-data.mjs
//   VANBLOG_SEED_BASE_URL=http://127.0.0.1:18080 VANBLOG_SEED_DEBUG_TOKEN=... node scripts/seed-dev-data.mjs
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

const baseUrl = (process.env.VANBLOG_SEED_BASE_URL || 'http://127.0.0.1:18080').replace(/\/+$/, '');
const baseOrigin = new URL(baseUrl).origin;
const forceSiteUpdate = process.argv.includes('--update-site');

const username = process.env.VANBLOG_SEED_USERNAME || process.env.VANBLOG_DEV_ADMIN_USERNAME || 'admin';
const password = process.env.VANBLOG_SEED_PASSWORD || process.env.VANBLOG_DEV_ADMIN_PASSWORD || 'admin123';
const nickname = process.env.VANBLOG_SEED_NICKNAME || 'Admin';

const sha256 = (value) => crypto.createHash('sha256').update(String(value)).digest('hex');

// Mirrors packages/admin/src/services/van-blog/encryptPwd.js.
const encryptPwd = (user, pwd) => {
  const lower = String(user).toLowerCase();
  return sha256(lower + sha256(sha256(sha256(sha256(pwd))) + sha256(lower)));
};

const readSecretIfExists = (filePath) => {
  try {
    const raw = fs.readFileSync(filePath, 'utf8').trim();
    return raw || '';
  } catch {
    return '';
  }
};

const resolveDebugToken = () =>
  process.env.VANBLOG_SEED_DEBUG_TOKEN ||
  process.env.VAN_BLOG_DEBUG_SUPER_TOKEN ||
  readSecretIfExists(path.join(rootDir, 'tests/native-dev/runtime/secrets/debug-super-token'));

const requestJson = async (pathname, options = {}) => {
  const url = `${baseUrl}${pathname}`;
  const response = await fetch(url, options);
  const text = await response.text();
  let body = null;
  try {
    body = text ? JSON.parse(text) : {};
  } catch {
    body = { raw: text };
  }
  return { response, body };
};

const ensureOk = (label, { response, body }) => {
  if (!response.ok || (body?.statusCode && body.statusCode >= 400)) {
    throw new Error(`${label} failed (${response.status}): ${JSON.stringify(body)}`);
  }
  return body?.data;
};

const fetchAllPaginated = async (pathname, listKey, headers, label, pageSize = 100) => {
  const items = [];
  const maxPages = 1000;
  for (let page = 1; page <= maxPages; page += 1) {
    const separator = pathname.includes('?') ? '&' : '?';
    const resp = ensureOk(
      label,
      await requestJson(`${pathname}${separator}page=${page}&pageSize=${pageSize}`, { headers }),
    );
    const batch = Array.isArray(resp?.[listKey]) ? resp[listKey] : [];
    items.push(...batch);
    const total = typeof resp?.total === 'number' ? resp.total : undefined;
    if (batch.length === 0) {
      break;
    }
    if (total !== undefined && items.length >= total) {
      break;
    }
    if (batch.length < pageSize) {
      break;
    }
  }
  return items;
};

const ensureInitializedAndGetToken = async () => {
  const check = await requestJson('/api/admin/init/check');
  const initialized = Boolean(ensureOk('init check', check)?.initialized);

  if (!initialized) {
    console.log('[seed-dev] site is uninitialized; running /api/admin/init');
    const initResult = await requestJson('/api/admin/init', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        user: {
          username,
          password: encryptPwd(username, password),
          nickname,
        },
        siteInfo: {
          author: 'VanBlog',
          authorDesc: 'Full-stack engineering notes on systems, web architecture, and databases.',
          authorLogo: '/logo.svg',
          authorLogoDark: '',
          siteLogo: '/logo.svg',
          siteLogoDark: '',
          favicon: '/logo.svg',
          siteName: 'VanBlog Dev',
          siteDesc: 'A local development blog populated with sample data',
          baseUrl,
          defaultTheme: 'dark',
          enableComment: 'true',
          showSubMenu: 'true',
          showAdminButton: 'true',
          showFriends: 'true',
          showCopyRight: 'true',
          showRSS: 'false',
          showRunningTime: 'true',
        },
      }),
    });
    ensureOk('init site', initResult);
  }

  const debugToken = resolveDebugToken();
  if (debugToken) {
    const res = await requestJson('/api/admin/auth/debug-token', {
      headers: { 'x-debug-super-token': debugToken },
    });
    if (res.response.ok && res.body?.data?.token) {
      return res.body.data.token;
    }
  }

  const loginRes = await requestJson('/api/admin/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      username,
      password: encryptPwd(username, password),
    }),
  });
  const loginData = ensureOk('admin login', loginRes);
  if (!loginData?.token) {
    throw new Error('admin login did not return a token; set VANBLOG_SEED_DEBUG_TOKEN or VANBLOG_SEED_PASSWORD');
  }
  return loginData.token;
};

const loadLocalizedFixture = () => {
  const fixturePath = path.join(__dirname, 'seed-dev-data.zh.json');
  if (!fs.existsSync(fixturePath)) {
    return {};
  }
  const parsed = JSON.parse(fs.readFileSync(fixturePath, 'utf8'));
  const normalizeBody = (items = []) =>
    items.map((item) => ({
      ...item,
      content: Array.isArray(item.content) ? item.content.join('\n') : item.content,
    }));
  return {
    categories: parsed.categories || [],
    privateCategories: parsed.privateCategories || [],
    articles: normalizeBody(parsed.articles),
    drafts: normalizeBody(parsed.drafts),
    moments: parsed.moments || [],
    links: parsed.links || [],
    navCategories: parsed.navCategories || [],
    navTools: parsed.navTools || [],
    commentsByPathname: parsed.commentsByPathname || {},
    series: parsed.series || [],
    reactionsByPathname: parsed.reactionsByPathname || {},
  };
};

const zhFixture = loadLocalizedFixture();

const sampleCategories = [
  'Architecture',
  'Frontend',
  'Backend',
  'Notes',
  ...(zhFixture.categories || []),
];
const samplePrivateCategories = zhFixture.privateCategories || [];

const sampleArticles = [
  {
    title: 'VanBlog Architecture & Service Topology Overview',
    pathname: 'vanblog-architecture-overview',
    category: 'Architecture',
    tags: ['VanBlog', 'Architecture', 'PostgreSQL'],
    top: 1,
    createdAt: '2026-11-18T10:30:00.000Z',
    content: [
      'A quick tour of how the public frontend, admin dashboard, NestJS API server, PostgreSQL, and Redis fit together under a single Caddy gateway.',
      '',
      '<!-- more -->',
      '',
      '## Service Topology',
      '',
      '| Service | Port | Responsibility |',
      '| --- | --- | --- |',
      '| Caddy | `18080` / `80` | Reverse proxy for website, admin, static assets, and API |',
      '| Server | `3000` | NestJS API, auth, search index, ISR triggers, native comments |',
      '| Website | `3001` | Next.js App Router SSR/ISR frontend |',
      '| Admin | `3002` | Umi + Ant Design Pro management SPA under `/admin/` |',
      '',
      '## Key Request Paths',
      '',
      '1. Public pages route to `website:3001` with nonce-based CSP and cache tags.',
      '2. `/api/*`, `/static/*`, `/rss/*`, and `/sitemap/*` proxy directly to `server:3000`.',
      '3. `/admin*` serves the SPA shell and static chunks from `admin:3002`.',
      '',
      '> Tip: When iterating locally, all three application packages run in watch mode so edits take effect immediately.',
      '',
      '```bash',
      '# Check local native dev stack health',
      'pnpm native:dev:status',
      '```',
    ].join('\n'),
  },
  {
    title: 'Markdown Rendering Showcase: Mermaid, KaTeX, and Code Blocks',
    pathname: 'markdown-rendering-showcase',
    category: 'Frontend',
    tags: ['Markdown', 'Mermaid', 'KaTeX'],
    top: 0,
    createdAt: '2026-11-24T14:15:00.000Z',
    content: [
      'A verification post covering headings, tables, math formulas, syntax-highlighted snippets, and browser-rendered Mermaid diagrams.',
      '',
      '<!-- more -->',
      '',
      '## Architecture Flowchart (Mermaid)',
      '',
      '```mermaid',
      'flowchart LR',
      '  Browser["Browser"] --> Caddy["Caddy Proxy"]',
      '  Caddy -->|/api/*| Server["NestJS Server"]',
      '  Caddy -->|/admin/*| Admin["Umi Admin"]',
      '  Caddy -->|/| Website["Next.js Frontend"]',
      '  Server --> PG[("PostgreSQL")]',
      '  Server --> Redis[("Redis")]',
      '```',
      '',
      '## Mathematical Expressions (KaTeX)',
      '',
      'Inline formula example: $E = mc^2$ and complexity bound $O(n \\log n)$.',
      '',
      '$$',
      '\\int_{0}^{\\infty} e^{-x^2}\\,dx = \\frac{\\sqrt{\\pi}}{2}',
      '$$',
      '',
      '## TypeScript Example',
      '',
      '```ts',
      'export function summarizeTags(tags: string[]): string {',
      '  return Array.from(new Set(tags.map((tag) => tag.trim()).filter(Boolean))).join(", ");',
      '}',
      '```',
    ].join('\n'),
  },
  {
    title: 'Cache Consistency Between PostgreSQL and Redis',
    pathname: 'postgres-redis-cache-consistency',
    category: 'Backend',
    tags: ['PostgreSQL', 'Redis', 'Caching'],
    top: 0,
    createdAt: '2026-11-29T09:00:00.000Z',
    content: [
      'Notes on pairing PostgreSQL durability with Redis hot-path caching and incremental page revalidation.',
      '',
      '<!-- more -->',
      '',
      '## Write-Through vs Explicit Invalidation',
      '',
      'Whenever an article, category, or site setting changes, the server updates PostgreSQL first and then triggers targeted ISR revalidation on the website control endpoint.',
      '',
      '## Checklist for Safe Cache Keys',
      '',
      '- Normalize query parameter ordering before computing cache keys.',
      '- Never cache responses for authenticated admin sessions or private-site gates.',
      '- Keep cache invalidation asynchronous so transient frontend restarts never fail an admin write.',
    ].join('\n'),
  },
  {
    title: 'Next.js App Router Revalidation & CSP Notes',
    pathname: 'nextjs-isr-csp-notes',
    category: 'Frontend',
    tags: ['Next.js', 'ISR', 'Security'],
    top: 0,
    createdAt: '2026-12-03T16:40:00.000Z',
    content: [
      'Balancing strict nonce-based Content-Security-Policy headers in production with ergonomic local debugging.',
      '',
      '<!-- more -->',
      '',
      '## Production vs Development CSP',
      '',
      'In production, `script-src` strictly enforces per-request nonces and `strict-dynamic`. In `NODE_ENV=development`, React and Turbopack rely on `eval()` for callstack reconstruction, so development mode adds `unsafe-eval` while keeping production locked down.',
      '',
      '## Revalidation Boundaries',
      '',
      'Tag pages, archive months, and detail views share bounded revalidation calls so publishing one post refreshes only affected routes.',
    ].join('\n'),
  },
  {
    title: 'Comparing Split Compose and Single-Container Deployment',
    pathname: 'split-compose-vs-all-in-one',
    category: 'Architecture',
    tags: ['Deployment', 'Caddy', 'PostgreSQL'],
    top: 0,
    createdAt: '2026-12-07T11:20:00.000Z',
    content: [
      'Trade-offs between running separate service containers and bundling the runtime into a single-container entrypoint.',
      '',
      '<!-- more -->',
      '',
      '## When to Pick Split Services',
      '',
      '- Independent scaling and clean log separation per container.',
      '- Faster incremental image updates when only the frontend or backend changes.',
      '',
      '## When to Pick Single-Container',
      '',
      '- Minimal operational footprint on a single small VPS with one process supervisor.',
    ].join('\n'),
  },
  {
    title: 'Weekend Notes: Keeping Local Dev Loops Fast',
    pathname: 'keeping-local-dev-loops-fast',
    category: 'Notes',
    tags: ['Workflow', 'Productivity'],
    top: 0,
    createdAt: '2026-12-10T20:05:00.000Z',
    content: [
      'Short reflections on why fast watch-mode reloads and focused unit tests beat full container rebuilds during feature iteration.',
      '',
      '<!-- more -->',
      '',
      '## Two-Speed Iteration',
      '',
      'Use native host watch processes for day-to-day UI and API changes, and reserve full container builds for release verification.',
    ].join('\n'),
  },
  {
    title: '[Sample] Hidden Article Visibility Check',
    pathname: 'sample-hidden-article',
    category: 'Notes',
    tags: ['Sample'],
    hidden: true,
    top: 0,
    createdAt: '2026-12-11T08:00:00.000Z',
    content: [
      'This sample article has `hidden: true` so you can verify hidden-post filtering in listings and direct URL access behavior.',
      '',
      '<!-- more -->',
      '',
      'Hidden articles should not appear in public list views while remaining manageable in the admin panel.',
    ].join('\n'),
  },
  {
    title: '[Sample] Password-Protected Article Check',
    pathname: 'sample-private-article',
    category: 'Notes',
    tags: ['Sample', 'Security'],
    private: true,
    password: '123456',
    top: 0,
    createdAt: '2026-12-11T12:00:00.000Z',
    content: [
      'This sample article is password-protected (password: `123456`) to test unlock flows in the reader UI.',
      '',
      '<!-- more -->',
      '',
      'If you can read this paragraph, password unlocking succeeded.',
    ].join('\n'),
  },
  ...(zhFixture.articles || []),
];

const sampleDrafts = [
  {
    title: 'Draft: Benchmark Notes on ISR Revalidation',
    category: 'Architecture',
    tags: ['Benchmark', 'ISR'],
    content: [
      'Work-in-progress draft collecting p50/p95 latencies across route revalidation calls.',
      '',
      '<!-- more -->',
      '',
      '- [ ] Measure cold SSR vs cached HTML latency',
      '- [ ] Compare tag invalidation fan-out',
    ].join('\n'),
  },
  {
    title: 'Draft: Theme Typography Polish Checklist',
    category: 'Frontend',
    tags: ['Typography', 'CSS'],
    content: [
      'Notes on spacing, code-block line height, and dark-mode contrast ratios.',
      '',
      '<!-- more -->',
      '',
      '- [ ] Audit heading anchor offsets under fixed navbar',
      '- [ ] Verify table overflow on narrow viewports',
    ].join('\n'),
  },
  ...(zhFixture.drafts || []),
];

const sampleMoments = [
  {
    content: 'Switched local development to native watch processes — frontend and API edits now reflect in seconds.',
    createdAt: '2026-12-08T10:00:00.000Z',
  },
  {
    content: 'Tested Mermaid flowcharts and KaTeX math blocks across both light and dark Markdown themes.',
    createdAt: '2026-12-09T15:30:00.000Z',
  },
  {
    content: 'Verified native comment threading, likes, and moderation settings on article and about pages.',
    createdAt: '2026-12-10T18:45:00.000Z',
  },
  {
    content: 'Populated sample posts, categories, friend links, and navigation tools for local UI review.',
    createdAt: '2026-12-11T09:20:00.000Z',
  },
  ...(zhFixture.moments || []),
];

const sampleLinks = [
  {
    name: 'VanBlog Docs',
    url: 'https://vanblog.mereith.com',
    desc: 'Official documentation and configuration reference.',
    logo: '/logo.svg',
  },
  {
    name: 'Dev Tools Hub',
    url: 'http://127.0.0.1:18080/nav',
    desc: 'Built-in navigation directory for engineering bookmarks.',
    logo: '/yly_tools_logo.png',
  },
  {
    name: 'API Swagger',
    url: 'http://127.0.0.1:18080/swagger',
    desc: 'Interactive OpenAPI schema when running in local dev mode.',
    logo: '/more.png',
  },
  ...(zhFixture.links || []),
];

const sampleSocials = [
  {
    type: 'github',
    value: 'https://github.com/Mereithhh/vanblog',
    displayName: 'GitHub',
    iconType: 'github',
    linkType: 'link',
  },
  {
    type: 'email',
    value: 'dev@example.com',
    displayName: 'Email',
    iconType: 'email',
    linkType: 'email',
  },
];

const sampleNavCategories = [
  { name: 'Developer Docs', description: 'Core frameworks and runtime references', sort: 1, hide: false },
  { name: 'Local Endpoints', description: 'Quick links for the local dev stack', sort: 2, hide: false },
  ...(zhFixture.navCategories || []),
];

const sampleNavTools = [
  {
    categoryName: 'Developer Docs',
    name: 'Next.js Documentation',
    url: 'https://nextjs.org/docs',
    logo: '/logo.svg',
    description: 'App Router, SSR, and caching documentation.',
    sort: 1,
    hide: false,
  },
  {
    categoryName: 'Developer Docs',
    name: 'NestJS Documentation',
    url: 'https://docs.nestjs.com',
    logo: '/more.png',
    description: 'Server framework modules, guards, and Swagger.',
    sort: 2,
    hide: false,
  },
  {
    categoryName: 'Local Endpoints',
    name: 'Admin Dashboard',
    url: '/admin/',
    logo: '/yly_tools_logo.png',
    description: 'Manage posts, drafts, comments, and settings.',
    sort: 1,
    hide: false,
  },
  {
    categoryName: 'Local Endpoints',
    name: 'RSS Feed',
    url: '/rss/feed.json',
    logo: '/logo.svg',
    description: 'Generated JSON feed for published articles.',
    sort: 2,
    hide: false,
  },
  ...(zhFixture.navTools || []),
];

const sampleSeries = zhFixture.series || [];
const sampleReactionsByPathname = zhFixture.reactionsByPathname || {};

const sampleAboutContent = [
  '# About This Blog',
  '',
  'This is a seeded **VanBlog** development workspace used to preview reading layouts, dark/light themes, native comments, and admin workflows.',
  '',
  '## Included Sample Content',
  '',
  '- Multiple categories, tags, pinned and standard articles',
  '- Mermaid diagrams, KaTeX equations, code blocks, and tables',
  '- Hidden and password-protected test articles (`123456`)',
  '- Drafts, moments, friend links, navigation tools, and threaded comments',
].join('\n');

const main = async () => {
  const token = await ensureInitializedAndGetToken();
  const authHeaders = {
    token,
    'content-type': 'application/json',
  };

  // 1. Update site info when unconfigured or explicitly requested.
  const siteInfoRes = await requestJson('/api/admin/meta/site', { headers: { token } });
  const currentSite = ensureOk('get siteInfo', siteInfoRes) || {};
  const needsSiteDefaults = !currentSite.siteName || !currentSite.authorLogo;

  if (forceSiteUpdate || needsSiteDefaults) {
    await requestJson('/api/admin/meta/site', {
      method: 'PUT',
      headers: authHeaders,
      body: JSON.stringify({
        ...currentSite,
        author: currentSite.author || 'VanBlog',
        authorDesc:
          currentSite.authorDesc ||
          'Full-stack engineering notes on systems, web architecture, and databases.',
        authorLogo: currentSite.authorLogo || '/logo.svg',
        siteName: currentSite.siteName || 'VanBlog Dev',
        siteDesc:
          !currentSite.siteDesc || currentSite.siteDesc === 'native dev stack'
            ? 'A local development blog populated with sample data'
            : currentSite.siteDesc,
        baseUrl: currentSite.baseUrl || baseUrl,
        enableComment: 'true',
        showSubMenu: 'true',
        showAdminButton: 'true',
        showFriends: 'true',
        showCopyRight: 'true',
        showRSS: 'false',
        showRunningTime: 'true',
      }),
    }).then((res) => ensureOk('update siteInfo', res));
    console.log('[seed-dev] updated siteInfo');
  }

  // 2. About page.
  const aboutRes = await requestJson('/api/admin/meta/about', { headers: { token } });
  const aboutData = ensureOk('get about', aboutRes);
  if (!aboutData?.content?.trim()) {
    ensureOk(
      'update about',
      await requestJson('/api/admin/meta/about', {
        method: 'PUT',
        headers: authHeaders,
        body: JSON.stringify({ content: sampleAboutContent }),
      }),
    );
    console.log('[seed-dev] populated about page');
  }

  // 3. Categories.
  const existingCategories =
    ensureOk(
      'list categories',
      await requestJson('/api/admin/category/all?detail=true', { headers: { token } }),
    ) || [];
  const categoryMap = new Map(
    existingCategories
      .map((item) =>
        typeof item === 'string'
          ? [item, { name: item, private: false }]
          : [item?.name, item],
      )
      .filter(([name]) => Boolean(name)),
  );
  const allCategoryNames = Array.from(
    new Set([
      ...sampleCategories,
      ...samplePrivateCategories.map((item) => item?.name).filter(Boolean),
    ]),
  );
  for (const name of allCategoryNames) {
    if (!categoryMap.has(name)) {
      ensureOk(
        `create category ${name}`,
        await requestJson('/api/admin/category', {
          method: 'POST',
          headers: authHeaders,
          body: JSON.stringify({ name }),
        }),
      );
      categoryMap.set(name, { name, private: false });
      console.log(`[seed-dev] created category: ${name}`);
    }
  }
  for (const category of samplePrivateCategories) {
    if (!category?.name || categoryMap.get(category.name)?.private) {
      continue;
    }
    ensureOk(
      `mark category private ${category.name}`,
      await requestJson(`/api/admin/category/${encodeURIComponent(category.name)}`, {
        method: 'PUT',
        headers: authHeaders,
        body: JSON.stringify({
          private: true,
          ...(category.password ? { password: category.password } : {}),
        }),
      }),
    );
    console.log(`[seed-dev] marked category private: ${category.name}`);
  }

  // 4. Articles (idempotent by pathname or title).
  const existingArticles = await fetchAllPaginated(
    '/api/admin/article',
    'articles',
    { token },
    'list articles',
  );
  const articleByPathname = new Map(
    existingArticles.filter((a) => a?.pathname).map((a) => [a.pathname, a]),
  );
  const articleByTitle = new Map(existingArticles.filter((a) => a?.title).map((a) => [a.title, a]));

  const seededArticles = [];
  for (const article of sampleArticles) {
    const existing = articleByPathname.get(article.pathname) || articleByTitle.get(article.title);
    if (existing) {
      seededArticles.push(existing);
      continue;
    }
    const created = ensureOk(
      `create article ${article.title}`,
      await requestJson('/api/admin/article', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify(article),
      }),
    );
    seededArticles.push(created);
    console.log(`[seed-dev] created article #${created.id}: ${article.title}`);
  }

  // 5. Drafts (idempotent by title).
  const existingDrafts = await fetchAllPaginated(
    '/api/admin/draft',
    'drafts',
    { token },
    'list drafts',
  );
  const existingDraftTitles = new Set(
    existingDrafts.map((d) => d?.title).filter(Boolean),
  );
  for (const draft of sampleDrafts) {
    if (existingDraftTitles.has(draft.title)) {
      continue;
    }
    ensureOk(
      `create draft ${draft.title}`,
      await requestJson('/api/admin/draft', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify(draft),
      }),
    );
    console.log(`[seed-dev] created draft: ${draft.title}`);
  }

  // 6. Moments (idempotent by content).
  const existingMoments = await fetchAllPaginated(
    '/api/admin/moment',
    'moments',
    { token },
    'list moments',
  );
  const existingMomentContents = new Set(
    existingMoments.map((m) => m?.content).filter(Boolean),
  );
  for (const moment of sampleMoments) {
    if (existingMomentContents.has(moment.content)) {
      continue;
    }
    ensureOk(
      'create moment',
      await requestJson('/api/admin/moment', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify(moment),
      }),
    );
    console.log(`[seed-dev] created moment: ${moment.content.slice(0, 48)}...`);
  }

  // 7. Friend links (idempotent by name).
  const existingLinks = ensureOk('list links', await requestJson('/api/admin/meta/link', { headers: { token } })) || [];
  const linkNames = new Set(existingLinks.map((l) => l?.name).filter(Boolean));
  for (const link of sampleLinks) {
    if (linkNames.has(link.name)) {
      continue;
    }
    ensureOk(
      `create link ${link.name}`,
      await requestJson('/api/admin/meta/link', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify(link),
      }),
    );
    console.log(`[seed-dev] created link: ${link.name}`);
  }

  // 8. Socials (idempotent by type).
  const existingSocials =
    ensureOk('list socials', await requestJson('/api/admin/meta/social', { headers: { token } })) || [];
  const socialTypes = new Set(existingSocials.map((s) => s?.type).filter(Boolean));
  for (const social of sampleSocials) {
    if (socialTypes.has(social.type)) {
      continue;
    }
    ensureOk(
      `create social ${social.type}`,
      await requestJson('/api/admin/meta/social', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify(social),
      }),
    );
    console.log(`[seed-dev] created social: ${social.type}`);
  }

  // 9. Navigation categories & tools.
  const existingNavCats =
    ensureOk('list nav categories', await requestJson('/api/admin/nav-category', { headers: { token } })) || [];
  const navCatByName = new Map(existingNavCats.map((c) => [c.name, c]));
  for (const cat of sampleNavCategories) {
    if (navCatByName.has(cat.name)) {
      continue;
    }
    const created = ensureOk(
      `create nav category ${cat.name}`,
      await requestJson('/api/admin/nav-category', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify(cat),
      }),
    );
    navCatByName.set(cat.name, created);
    console.log(`[seed-dev] created nav category: ${cat.name}`);
  }

  const existingNavTools =
    ensureOk('list nav tools', await requestJson('/api/admin/nav-tool', { headers: { token } })) || [];
  const navToolKeys = new Set(existingNavTools.map((t) => `${t.categoryId}:${t.name}`));
  for (const tool of sampleNavTools) {
    const category = navCatByName.get(tool.categoryName);
    if (!category?._id) {
      continue;
    }
    const key = `${category._id}:${tool.name}`;
    if (navToolKeys.has(key)) {
      continue;
    }
    const { categoryName: _, ...payload } = tool;
    ensureOk(
      `create nav tool ${tool.name}`,
      await requestJson('/api/admin/nav-tool', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ ...payload, categoryId: category._id }),
      }),
    );
    console.log(`[seed-dev] created nav tool: ${tool.name}`);
  }

  // 10. Native comments on the first public English article, two Chinese articles, /about, and /link (5 visitor writes max per 10-minute rate window).
  const commentTargets = [];
  const seededByPathname = new Map(
    seededArticles.filter((a) => a?.pathname).map((a) => [a.pathname, a]),
  );
  if (seededArticles[0]?.id) {
    commentTargets.push({
      target: `post:${seededArticles[0].id}`,
      root: {
        nick: 'Reader Alice',
        mail: 'alice@example.com',
        link: 'https://example.com',
        content: 'Clean architecture breakdown! The Caddy routing summary is super clear.',
      },
      reply: {
        nick: 'Admin',
        mail: 'dev@example.com',
        content: 'Thanks! Everything stays behind a single reverse proxy entrypoint.',
      },
    });
  }
  for (const [pathname, commentSpec] of Object.entries(zhFixture.commentsByPathname || {})) {
    const matched = seededByPathname.get(pathname);
    if (matched?.id && commentSpec?.root) {
      commentTargets.push({
        target: `post:${matched.id}`,
        root: commentSpec.root,
        reply: commentSpec.reply,
      });
    }
  }
  commentTargets.push(
    {
      target: 'page:about',
      root: {
        nick: 'Charlie',
        mail: 'charlie@example.com',
        content: 'Hello from the seeded dev workspace!',
      },
    },
    {
      target: 'page:link',
      root: {
        nick: 'Dana',
        mail: 'dana@example.com',
        content: 'Testing friend-link page comments and markdown formatting with `inline code`.',
      },
    },
  );

  // Omit the admin token when creating reader comments so server keeps fixture nick/mail/link instead of overwriting with Admin.
  const publicCommentHeaders = {
    'content-type': 'application/json',
    origin: baseOrigin,
  };
  const adminCommentHeaders = {
    ...publicCommentHeaders,
    token,
  };

  for (const spec of commentTargets) {
    const listRes = await requestJson(`/api/public/comment?target=${encodeURIComponent(spec.target)}&page=1`);
    const existingCount = listRes.body?.data?.count ?? 0;
    if (existingCount > 0) {
      continue;
    }
    const createdRoot = ensureOk(
      `create comment on ${spec.target}`,
      await requestJson('/api/public/comment', {
        method: 'POST',
        headers: publicCommentHeaders,
        body: JSON.stringify({ target: spec.target, ...spec.root }),
      }),
    );
    const rootComment = createdRoot?.comment;
    const rootId = rootComment?.id;
    if (!rootId || rootComment?.nick !== spec.root.nick) {
      throw new Error(
        `[seed-dev] unexpected seeded comment author on ${spec.target}: expected ${spec.root.nick}, got ${rootComment?.nick}`,
      );
    }
    if (createdRoot?.status && createdRoot.status !== 'approved') {
      ensureOk(
        `approve comment #${rootId}`,
        await requestJson(`/api/admin/comment/${rootId}`, {
          method: 'PATCH',
          headers: adminCommentHeaders,
          body: JSON.stringify({ status: 'approved' }),
        }),
      );
    }
    console.log(`[seed-dev] created comment #${rootId} (${rootComment.nick}) on ${spec.target}`);

    if (rootId && spec.reply) {
      await requestJson(`/api/admin/comment/${rootId}/reply`, {
        method: 'POST',
        headers: adminCommentHeaders,
        body: JSON.stringify({
          content: spec.reply.content,
        }),
      }).then((res) => ensureOk(`create reply on ${spec.target}`, res));
      await requestJson(`/api/public/comment/${rootId}/like`, {
        method: 'POST',
        headers: publicCommentHeaders,
        body: JSON.stringify({}),
      });
    }
  }

  // 11. Series (idempotent by slug).
  const existingSeries = await fetchAllPaginated(
    '/api/admin/series',
    'items',
    { token },
    'list series',
  );
  const seriesBySlug = new Map(
    existingSeries.filter((s) => s?.slug).map((s) => [s.slug, s]),
  );
  for (const spec of sampleSeries) {
    let series = seriesBySlug.get(spec.slug);
    if (!series) {
      series = ensureOk(
        `create series ${spec.slug}`,
        await requestJson('/api/admin/series', {
          method: 'POST',
          headers: authHeaders,
          body: JSON.stringify({
            slug: spec.slug,
            title: spec.title,
            description: spec.description,
            status: spec.status || 'published',
            sortOrder: spec.sortOrder || 0,
          }),
        }),
      );
      seriesBySlug.set(spec.slug, series);
      console.log(`[seed-dev] created series #${series.id}: ${spec.title}`);
    }
    const targetIds = (spec.itemPathnames || [])
      .map((pathname) => seededByPathname.get(pathname)?.id)
      .filter((id) => Number.isFinite(Number(id)) && Number(id) > 0)
      .map(Number);
    if (targetIds.length > 0 && Number(series?.itemCount || 0) === 0) {
      await requestJson(`/api/admin/series/${series.id}/items`, {
        method: 'PUT',
        headers: authHeaders,
        body: JSON.stringify({
          expectedVersion: Number(series.version || 1),
          articleIds: targetIds,
        }),
      }).then((res) => ensureOk(`attach series items ${spec.slug}`, res));
      console.log(`[seed-dev] attached ${targetIds.length} chapters to series ${spec.slug}`);
    }
  }

  // 12. Anonymous article reactions (idempotent when an article already has >= 1 reaction).
  const reactionEntries = Object.entries(sampleReactionsByPathname);
  if (reactionEntries.length > 0) {
    const firstMatched = reactionEntries
      .map(([pathname]) => seededByPathname.get(pathname))
      .find((item) => item?.id);
    if (firstMatched?.id) {
      const voterCookies = [];
      let publicReactionsEnabled = true;
      for (let voterIdx = 0; voterIdx < 5; voterIdx += 1) {
        const cookieProbe = await fetch(`${baseUrl}/api/public/article/${firstMatched.id}/reactions`);
        if (cookieProbe.status === 401 || cookieProbe.status === 403 || cookieProbe.status === 404) {
          publicReactionsEnabled = false;
          break;
        }
        const rawSetCookies =
          typeof cookieProbe.headers.getSetCookie === 'function'
            ? cookieProbe.headers.getSetCookie()
            : [cookieProbe.headers.get('set-cookie')].filter(Boolean);
        const cookiePair = rawSetCookies
          .map((item) => String(item || '').split(';')[0].trim())
          .find((pair) => pair.startsWith('vanblog_reaction_uid='));
        if (cookiePair) {
          voterCookies.push(cookiePair);
        }
      }

      if (publicReactionsEnabled && voterCookies.length > 0) {
        for (let entryIdx = 0; entryIdx < reactionEntries.length; entryIdx += 1) {
          const [pathname, counts] = reactionEntries[entryIdx];
          const matched = seededByPathname.get(pathname);
          if (!matched?.id) {
            continue;
          }
          const currentRes = await requestJson(`/api/public/article/${matched.id}/reactions`);
          const existingTotal = Object.values(currentRes.body?.data?.counts || {}).reduce(
            (sum, value) => sum + Number(value || 0),
            0,
          );
          if (currentRes.response.ok && existingTotal > 0) {
            continue;
          }
          let applied = 0;
          const reactionTypes = ['like', 'fire', 'idea', 'celebrate'];
          for (let typeIdx = 0; typeIdx < reactionTypes.length; typeIdx += 1) {
            const reactionType = reactionTypes[typeIdx];
            const desiredCount = Math.min(Number(counts?.[reactionType] || 0), voterCookies.length);
            for (let k = 0; k < desiredCount; k += 1) {
              // Spread writes across simulated voters so no single voter exceeds per-minute limits.
              const voterCookie = voterCookies[(entryIdx + typeIdx + k) % voterCookies.length];
              let res = await requestJson(`/api/public/article/${matched.id}/reactions`, {
                method: 'POST',
                headers: {
                  'content-type': 'application/json',
                  origin: baseOrigin,
                  cookie: voterCookie,
                },
                body: JSON.stringify({ reaction: reactionType, active: true }),
              });
              if (res.response.status === 429) {
                const retrySeconds = Math.min(
                  Math.max(Number(res.body?.retryAfterSeconds || 60), 1),
                  65,
                );
                await new Promise((resolve) => setTimeout(resolve, (retrySeconds + 1) * 1000));
                res = await requestJson(`/api/public/article/${matched.id}/reactions`, {
                  method: 'POST',
                  headers: {
                    'content-type': 'application/json',
                    origin: baseOrigin,
                    cookie: voterCookie,
                  },
                  body: JSON.stringify({ reaction: reactionType, active: true }),
                });
              }
              ensureOk(`seed reaction ${reactionType} on ${pathname}`, res);
              applied += 1;
            }
          }
          if (applied > 0) {
            console.log(`[seed-dev] seeded ${applied} reactions on ${pathname}`);
          }
        }
      }
    }
  }

  console.log(`[seed-dev] done against ${baseUrl}`);
};

main().catch((error) => {
  console.error('[seed-dev] failed:', error);
  process.exit(1);
});
