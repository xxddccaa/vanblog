import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { runBlogBrowserE2E } from './blog-browser.e2e.mjs';

function startFixtureServer() {
  const routes = new Map([
    [
      '/robots.txt',
      {
        status: 200,
        contentType: 'text/plain; charset=utf-8',
        body: 'User-agent: *\nAllow: /\nDisallow: /admin/\n',
      },
    ],
    [
      '/llms.txt',
      {
        status: 200,
        contentType: 'text/plain; charset=utf-8',
        body: '# VanBlog Fixture\n\n> Fixture description\n\n## Articles\n\n- [Fixture Article](/post/fixture-post.md)\n',
      },
    ],
    [
      '/post/fixture-post.md',
      {
        status: 200,
        contentType: 'text/markdown; charset=utf-8',
        body: '# Fixture Article\n\nHello **Markdown** world.\n',
      },
    ],
    [
      '/api/public/article/fixture-post/markdown',
      {
        status: 200,
        contentType: 'text/markdown; charset=utf-8',
        body: '# Fixture Article\n\nHello **Markdown** world.\n',
      },
    ],
    [
      '/',
      {
        status: 200,
        contentType: 'text/html; charset=utf-8',
        body: `<!doctype html>
<html lang="zh-CN">
<head><title>VanBlog Fixture Home</title></head>
<body>
  <header>
    <button type="button" title="搜索" id="search-btn"><span>S</span></button>
    <button type="button" aria-label="切换到暗色模式" id="theme-btn">Theme</button>
  </header>
  <main>
    <a href="/post/fixture-post">Fixture Article</a>
  </main>
  <div id="search-dialog" role="dialog" style="display:none">
    <input type="text" placeholder="搜索文章" />
    <a href="/post/fixture-post">Fixture Article</a>
  </div>
  <script>
    const themeBtn = document.getElementById('theme-btn');
    themeBtn.addEventListener('click', () => {
      const nextDark = !document.documentElement.classList.contains('dark');
      document.documentElement.classList.toggle('dark', nextDark);
      localStorage.setItem('theme', nextDark ? 'dark' : 'light');
      themeBtn.setAttribute('aria-label', nextDark ? '切换到亮色模式' : '切换到暗色模式');
    });
    const searchBtn = document.getElementById('search-btn');
    const dialog = document.getElementById('search-dialog');
    searchBtn.addEventListener('click', () => {
      dialog.style.display = 'block';
      dialog.querySelector('input').focus();
    });
    document.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape') dialog.style.display = 'none';
    });
  </script>
</body>
</html>`,
      },
    ],
    [
      '/post/fixture-post',
      {
        status: 200,
        contentType: 'text/html; charset=utf-8',
        body: `<!doctype html>
<html lang="zh-CN">
<head><title>Fixture Article</title></head>
<body>
  <article>
    <h1>Fixture Article</h1>
    <button type="button" data-testid="copy-markdown-btn" aria-label="复制 Markdown" id="copy-md">Copy MD</button>
    <div class="markdown-body"><p>Hello <strong>Markdown</strong> world.</p></div>
  </article>
  <section id="comments">
    <div role="tablist">
      <button type="button" role="tab" aria-selected="true" id="tab-write">编辑</button>
      <button type="button" role="tab" aria-selected="false" id="tab-preview">预览</button>
    </div>
    <button type="button" aria-label="加粗" id="bold-btn">B</button>
    <div id="write-pane" role="tabpanel">
      <textarea name="content" id="comment-input"></textarea>
    </div>
    <div id="preview-pane" role="tabpanel" hidden></div>
  </section>
  <script>
    const copyBtn = document.getElementById('copy-md');
    copyBtn.addEventListener('click', async () => {
      const res = await fetch('/api/public/article/fixture-post/markdown');
      const md = await res.text();
      await navigator.clipboard.writeText(md);
      copyBtn.setAttribute('aria-label', '已复制 Markdown');
    });
    const input = document.getElementById('comment-input');
    const writePane = document.getElementById('write-pane');
    const preview = document.getElementById('preview-pane');
    document.getElementById('bold-btn').addEventListener('click', () => {
      input.value += '**加粗文本**';
      localStorage.setItem('vb-comment-draft:post:1:root', input.value);
    });
    document.getElementById('tab-preview').addEventListener('click', () => {
      writePane.hidden = true;
      preview.innerHTML = '<strong>加粗文本</strong>';
      preview.hidden = false;
    });
  </script>
</body>
</html>`,
      },
    ],
    [
      '/admin/user/login',
      {
        status: 200,
        contentType: 'text/html; charset=utf-8',
        body: `<!doctype html>
<html lang="zh-CN">
<head><title>Admin Login</title></head>
<body>
  <form id="login-form">
    <input type="text" placeholder="用户名" />
    <input type="password" placeholder="密码" />
    <button type="submit">登录</button>
  </form>
  <script>
    document.getElementById('login-form').addEventListener('submit', (ev) => {
      ev.preventDefault();
      window.location.href = '/admin/article';
    });
  </script>
</body>
</html>`,
      },
    ],
    [
      '/admin/article',
      {
        status: 200,
        contentType: 'text/html; charset=utf-8',
        body: `<!doctype html>
<html lang="zh-CN">
<head><title>Admin Articles</title></head>
<body><main><h1>文章管理</h1></main></body>
</html>`,
      },
    ],
  ]);

  const server = http.createServer((req, res) => {
    const pathname = new URL(req.url || '/', 'http://127.0.0.1').pathname;
    if (pathname === '/admin') {
      res.writeHead(308, { Location: '/admin/' });
      res.end();
      return;
    }
    const route = routes.get(pathname);
    if (!route) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
      return;
    }
    res.writeHead(route.status, { 'Content-Type': route.contentType });
    res.end(route.body);
  });

  return new Promise((resolve, reject) => {
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') {
        reject(new Error('Failed to bind fixture server port'));
        return;
      }
      resolve({
        server,
        baseUrl: `http://127.0.0.1:${address.port}`,
      });
    });
  });
}

test('Playwright blog browser E2E runner executes all checks against fixture server', async () => {
  const { server, baseUrl } = await startFixtureServer();
  try {
    const result = await runBlogBrowserE2E({
      baseUrl,
      articlePath: '/post/fixture-post',
      articleTitle: 'Fixture Article',
      adminUsername: 'admin',
      adminPassword: 'fixture-password',
      expectSubpathRedirect: true,
    });
    assert.equal(result.ok, true);
    assert.equal(result.articlePath, '/post/fixture-post');
    assert.equal(result.checkedAdminLogin, true);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
