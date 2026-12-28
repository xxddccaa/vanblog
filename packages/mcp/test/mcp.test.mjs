import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import test from 'node:test';

import { MAX_UPLOAD_BYTES, VanBlogClient } from '../src/client.mjs';
import { createJsonRpcHandler, startMcpStdioServer } from '../src/server.mjs';
import {
  ARTICLE_TOOLS,
  COMMENTS_OPS_TOOLS,
  DRAFTS_DOCS_TOOLS,
  SITE_META_TOOLS,
  TOOL_DEFINITIONS,
  TOOL_REQUIRED_SCOPES,
  filterToolsByScopes,
  isToolAllowedForScopes,
} from '../src/tools.mjs';

const startMockServer = async (handler) => {
  const requests = [];
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) {
      chunks.push(chunk);
    }
    const rawBody = Buffer.concat(chunks);
    const url = new URL(req.url, 'http://127.0.0.1');
    requests.push({
      method: req.method,
      pathname: url.pathname,
      search: url.search,
      headers: req.headers,
      rawBody,
    });
    await handler({ req, res, url, rawBody, requests });
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    requests,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
};

test('MCP tools/list exposes curated safe blog tools and excludes destructive system tools', async () => {
  const client = new VanBlogClient({
    baseUrl: 'http://127.0.0.1:3000',
    token: 'test-token',
    fetchImpl: async () => new Response('{}'),
  });
  const handle = createJsonRpcHandler({ client });

  const initRes = await handle({
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: { protocolVersion: '2024-11-05' },
  });
  assert.equal(initRes.result.serverInfo.name, 'vanblog-mcp');
  assert.equal(initRes.result.protocolVersion, '2024-11-05');
  assert.deepEqual(initRes.result.capabilities, { tools: {}, resources: {} });

  const notifyRes = await handle({
    jsonrpc: '2.0',
    method: 'notifications/initialized',
  });
  assert.equal(notifyRes, null);

  const pingRes = await handle({ jsonrpc: '2.0', id: 2, method: 'ping' });
  assert.deepEqual(pingRes.result, {});

  const listRes = await handle({ jsonrpc: '2.0', id: 3, method: 'tools/list' });
  const names = listRes.result.tools.map((t) => t.name);
  assert.equal(names.length, TOOL_DEFINITIONS.length);
  assert.ok(names.includes('verify_token'));
  assert.ok(names.includes('create_article'));
  assert.ok(names.includes('list_article_revisions'));
  assert.ok(names.includes('get_article_revision'));
  assert.ok(names.includes('restore_article_revision'));
  assert.ok(names.includes('publish_draft'));
  assert.ok(names.includes('schedule_draft'));
  assert.ok(names.includes('delete_draft'));
  assert.ok(names.includes('convert_draft_to_document'));
  assert.ok(names.includes('update_moment'));
  assert.ok(names.includes('delete_moment'));
  assert.ok(names.includes('list_documents'));
  assert.ok(names.includes('hybrid_search_blog'));
  assert.ok(names.includes('convert_document_to_draft'));
  assert.ok(names.includes('list_images'));
  assert.ok(names.includes('upload_image'));
  assert.ok(names.includes('get_site_meta'));
  assert.ok(names.includes('manage_category'));
  assert.ok(names.includes('manage_tag'));
  assert.ok(names.includes('get_about'));
  assert.ok(names.includes('update_about'));
  assert.ok(names.includes('manage_links'));
  assert.ok(names.includes('manage_menus'));
  assert.ok(names.includes('get_comment_stats'));
  assert.ok(names.includes('moderate_comment'));
  assert.ok(names.includes('preview_public_mask'));
  assert.ok(names.includes('list_pipelines'));
  assert.ok(names.includes('get_pipeline_config'));
  assert.ok(names.includes('get_pipeline'));
  assert.ok(names.includes('list_pipeline_logs'));
  assert.ok(names.includes('create_pipeline_draft'));
  assert.ok(names.includes('update_pipeline_draft'));
  assert.ok(names.includes('manage_nav_categories'));
  assert.ok(names.includes('manage_nav_tools'));

  for (const forbidden of [
    'backup',
    'clear_all',
    'create_token',
    'update_setting',
    'restore_password',
    'run_pipeline',
    'trigger_pipeline',
    'delete_pipeline',
  ]) {
    assert.equal(
      names.some((name) => name.includes(forbidden)),
      false,
      `Forbidden system tool matching "${forbidden}" must not be registered`,
    );
  }
});

test('MCP stdio server handles verify_token, create_article, publish_draft, and moderate_comment end-to-end', async () => {
  const mock = await startMockServer(async ({ req, res, url, rawBody }) => {
    assert.equal(req.headers.token, 'scoped-token');
    assert.equal(req.headers.authorization, undefined);

    res.setHeader('Content-Type', 'application/json');

    if (req.method === 'GET' && url.pathname === '/api/admin/token/verify') {
      res.end(
        JSON.stringify({
          statusCode: 200,
          data: {
            valid: true,
            name: 'mcp',
            tokenType: 'api',
            scopes: ['content:read', 'content:write', 'comment:moderate'],
          },
        }),
      );
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/admin/article') {
      const body = JSON.parse(rawBody.toString('utf8'));
      res.end(
        JSON.stringify({
          statusCode: 200,
          data: { id: 42, title: body.title, pathname: body.pathname },
        }),
      );
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/admin/draft/publish') {
      const body = JSON.parse(rawBody.toString('utf8'));
      res.end(
        JSON.stringify({
          statusCode: 200,
          data: { id: 99, draftId: Number(url.searchParams.get('id')), hidden: body.hidden },
        }),
      );
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/admin/comment/batch') {
      const body = JSON.parse(rawBody.toString('utf8'));
      res.end(
        JSON.stringify({
          statusCode: 200,
          data: { updated: body.ids.length, failed: [] },
        }),
      );
      return;
    }

    if (req.method === 'PATCH' && url.pathname === '/api/admin/comment/5') {
      const body = JSON.parse(rawBody.toString('utf8'));
      res.end(JSON.stringify({ statusCode: 200, data: { id: 5, ...body } }));
      return;
    }

    if (req.method === 'DELETE' && url.pathname === '/api/admin/comment/5') {
      res.end(JSON.stringify({ statusCode: 200, data: { id: 5, deleted: true } }));
      return;
    }

    if (req.method === 'DELETE' && url.pathname === '/api/admin/comment/5/purge') {
      res.end(JSON.stringify({ statusCode: 200, data: { purged: 1 } }));
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/admin/article/42/revisions') {
      res.end(JSON.stringify({ statusCode: 200, data: [{ id: 7, articleId: 42, title: 'v1' }] }));
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/admin/article/42/revisions/7') {
      res.end(JSON.stringify({ statusCode: 200, data: { id: 7, articleId: 42, content: 'old body' } }));
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/admin/article/42/revisions/7/restore') {
      res.end(
        JSON.stringify({
          statusCode: 200,
          data: { article: { id: 42, content: 'old body' }, restoredFromRevisionId: 7 },
        }),
      );
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/admin/draft/7/schedule') {
      const body = JSON.parse(rawBody.toString('utf8'));
      res.end(
        JSON.stringify({
          statusCode: 200,
          data: { id: 7, scheduledAt: body.scheduledAt, scheduledOptions: { pathname: body.pathname } },
        }),
      );
      return;
    }

    res.statusCode = 403;
    res.end(JSON.stringify({ statusCode: 403, message: 'Forbidden resource' }));
  });

  try {
    const client = new VanBlogClient({ baseUrl: mock.baseUrl, token: 'scoped-token' });
    const input = new PassThrough();
    const output = new PassThrough();
    const lines = [];
    output.on('data', (chunk) => {
      lines.push(chunk.toString('utf8'));
    });

    const server = startMcpStdioServer({ client, input, output });
    const send = (obj) => input.write(`${JSON.stringify(obj)}\n`);

    send({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'verify_token', arguments: {} } });
    send({
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: {
        name: 'create_article',
        arguments: { title: 'Hello MCP', category: 'Notes', content: '# Hi', pathname: 'hello-mcp' },
      },
    });
    send({
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: { name: 'publish_draft', arguments: { id: 7, hidden: false } },
    });
    send({
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: { name: 'moderate_comment', arguments: { ids: [10, 11], action: 'approve' } },
    });
    send({
      jsonrpc: '2.0',
      id: 5,
      method: 'tools/call',
      params: { name: 'moderate_comment', arguments: { id: 5, action: 'approve' } },
    });
    send({
      jsonrpc: '2.0',
      id: 6,
      method: 'tools/call',
      params: { name: 'moderate_comment', arguments: { id: 5, action: 'delete' } },
    });
    send({
      jsonrpc: '2.0',
      id: 7,
      method: 'tools/call',
      params: { name: 'purge_comment', arguments: { id: 5, confirm: true } },
    });
    send({
      jsonrpc: '2.0',
      id: 8,
      method: 'tools/call',
      params: { name: 'moderate_comment', arguments: { id: 5 } },
    });
    send({
      jsonrpc: '2.0',
      id: 9,
      method: 'tools/call',
      params: { name: 'list_moments', arguments: { page: 1 } },
    });
    send({
      jsonrpc: '2.0',
      id: 10,
      method: 'tools/call',
      params: { name: 'list_article_revisions', arguments: { id: 42 } },
    });
    send({
      jsonrpc: '2.0',
      id: 11,
      method: 'tools/call',
      params: { name: 'get_article_revision', arguments: { id: 42, revisionId: 7 } },
    });
    send({
      jsonrpc: '2.0',
      id: 12,
      method: 'tools/call',
      params: { name: 'restore_article_revision', arguments: { id: 42, revisionId: 7 } },
    });
    send({
      jsonrpc: '2.0',
      id: 13,
      method: 'tools/call',
      params: {
        name: 'schedule_draft',
        arguments: { id: 7, scheduledAt: '2026-12-20T08:00:00.000Z', pathname: 'scheduled-mcp' },
      },
    });

    input.end();
    await server.waitForIdle();
    server.close();

    const parsed = lines
      .join('')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));

    assert.equal(parsed.length, 13);
    assert.deepEqual(JSON.parse(parsed[0].result.content[0].text), {
      valid: true,
      name: 'mcp',
      tokenType: 'api',
      scopes: ['content:read', 'content:write', 'comment:moderate'],
    });
    assert.deepEqual(JSON.parse(parsed[1].result.content[0].text), {
      id: 42,
      title: 'Hello MCP',
      pathname: 'hello-mcp',
    });
    assert.deepEqual(JSON.parse(parsed[2].result.content[0].text), {
      id: 99,
      draftId: 7,
      hidden: false,
    });
    assert.deepEqual(JSON.parse(parsed[3].result.content[0].text), {
      updated: 2,
      failed: [],
    });
    assert.deepEqual(JSON.parse(parsed[4].result.content[0].text), {
      id: 5,
      status: 'approved',
    });
    assert.deepEqual(JSON.parse(parsed[5].result.content[0].text), {
      id: 5,
      deleted: true,
    });
    assert.deepEqual(JSON.parse(parsed[6].result.content[0].text), {
      purged: 1,
    });
    assert.equal(parsed[7].result.isError, true);
    assert.match(parsed[7].result.content[0].text, /At least one of action, status, pinned, or content/);
    assert.equal(parsed[8].result.isError, true);
    assert.match(parsed[8].result.content[0].text, /HTTP 403.*insufficient API token scope/);
    assert.deepEqual(JSON.parse(parsed[9].result.content[0].text), [
      { id: 7, articleId: 42, title: 'v1' },
    ]);
    assert.deepEqual(JSON.parse(parsed[10].result.content[0].text), {
      id: 7,
      articleId: 42,
      content: 'old body',
    });
    assert.deepEqual(JSON.parse(parsed[11].result.content[0].text), {
      article: { id: 42, content: 'old body' },
      restoredFromRevisionId: 7,
    });
    assert.deepEqual(JSON.parse(parsed[12].result.content[0].text), {
      id: 7,
      scheduledAt: '2026-12-20T08:00:00.000Z',
      scheduledOptions: { pathname: 'scheduled-mcp' },
    });
  } finally {
    await mock.close();
  }
});

test('upload_image sends multipart/form-data file field, forwards watermark/compress flags, and rejects unsupported extensions including svg/avif', async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'vanblog-mcp-test-'));
  const imgPath = path.join(tempDir, 'sample.png');
  const txtPath = path.join(tempDir, 'notes.txt');
  const svgPath = path.join(tempDir, 'vector.svg');
  const avifPath = path.join(tempDir, 'photo.avif');
  await fs.writeFile(imgPath, Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  await fs.writeFile(txtPath, 'not an image');
  await fs.writeFile(svgPath, '<svg></svg>');
  await fs.writeFile(avifPath, 'avif-stub');

  const mock = await startMockServer(async ({ req, res, url, rawBody }) => {
    assert.equal(req.method, 'POST');
    assert.equal(url.pathname, '/api/admin/img/upload');
    assert.equal(req.headers.token, 'media-token');
    assert.equal(url.searchParams.get('withWaterMark'), 'true');
    assert.equal(url.searchParams.get('waterMarkText'), 'vanblog');
    assert.equal(url.searchParams.get('skipCompress'), 'true');
    assert.match(String(req.headers['content-type']), /multipart\/form-data/);
    const bodyStr = rawBody.toString('utf8');
    assert.match(bodyStr, /name="file"; filename="sample\.png"/);
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ statusCode: 200, data: { src: '/static/img/sample.webp', isNew: true } }));
  });

  try {
    const client = new VanBlogClient({ baseUrl: mock.baseUrl, token: 'media-token' });
    const uploaded = await client.uploadImage({
      filePath: imgPath,
      withWaterMark: true,
      waterMarkText: 'vanblog',
      skipCompress: true,
    });
    assert.deepEqual(uploaded, { src: '/static/img/sample.webp', isNew: true });

    await assert.rejects(() => client.uploadImage({ filePath: txtPath }), /Unsupported image extension/);
    await assert.rejects(() => client.uploadImage({ filePath: svgPath }), /Unsupported image extension/);
    await assert.rejects(() => client.uploadImage({ filePath: avifPath }), /Unsupported image extension/);
  } finally {
    await mock.close();
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});

test('MCP tools support drafts/moments deletion, media listing, documents workflow, comment stats, and meta:write tools', async () => {
  const mock = await startMockServer(async ({ req, res, url, rawBody }) => {
    res.setHeader('Content-Type', 'application/json');
    const body = rawBody.length ? JSON.parse(rawBody.toString('utf8')) : null;

    if (req.method === 'GET' && url.pathname === '/api/admin/token/verify') {
      res.end(
        JSON.stringify({
          statusCode: 200,
          data: { valid: true, scopes: ['admin:full'] },
        }),
      );
      return;
    }

    if (req.method === 'DELETE' && url.pathname === '/api/admin/draft/7') {
      res.end(JSON.stringify({ statusCode: 200, data: { acknowledged: true } }));
      return;
    }
    if (req.method === 'POST' && url.pathname === '/api/admin/draft/7/convert-to-document') {
      res.end(JSON.stringify({ statusCode: 200, data: { id: 101, library_id: body.libraryId } }));
      return;
    }
    if (req.method === 'PUT' && url.pathname === '/api/admin/moment/5') {
      res.end(JSON.stringify({ statusCode: 200, data: { id: 5, content: body.content } }));
      return;
    }
    if (req.method === 'DELETE' && url.pathname === '/api/admin/moment/5') {
      res.end(JSON.stringify({ statusCode: 200, data: { success: true } }));
      return;
    }
    if (req.method === 'GET' && url.pathname === '/api/admin/img/all') {
      res.end(JSON.stringify({ statusCode: 200, data: [{ sign: 'abc', realPath: '/static/img/a.webp' }] }));
      return;
    }
    if (req.method === 'GET' && url.pathname === '/api/admin/img') {
      res.end(
        JSON.stringify({
          statusCode: 200,
          data: { total: 1, data: [{ sign: 'abc', realPath: '/static/img/a.webp' }] },
        }),
      );
      return;
    }
    if (req.method === 'GET' && url.pathname === '/api/admin/document/libraries') {
      res.end(JSON.stringify({ statusCode: 200, data: [{ id: 1, title: 'Notes', type: 'library' }] }));
      return;
    }
    if (req.method === 'GET' && url.pathname === '/api/admin/document/tree') {
      res.end(JSON.stringify({ statusCode: 200, data: [{ id: 1, children: [{ id: 12, title: 'Note' }] }] }));
      return;
    }
    if (req.method === 'POST' && url.pathname === '/api/admin/document') {
      res.end(JSON.stringify({ statusCode: 200, data: { id: 12, ...body } }));
      return;
    }
    if (req.method === 'PUT' && url.pathname === '/api/admin/document/12') {
      res.end(JSON.stringify({ statusCode: 200, data: { acknowledged: true, ...body } }));
      return;
    }
    if (req.method === 'PUT' && url.pathname === '/api/admin/document/12/move') {
      res.end(JSON.stringify({ statusCode: 200, data: { acknowledged: true, ...body } }));
      return;
    }
    if (req.method === 'POST' && url.pathname === '/api/admin/document/12/convert-to-draft') {
      res.end(JSON.stringify({ statusCode: 200, data: { id: 88, category: body.category } }));
      return;
    }
    if (req.method === 'DELETE' && url.pathname === '/api/admin/document/12') {
      res.end(JSON.stringify({ statusCode: 200, data: true }));
      return;
    }
    if (req.method === 'GET' && url.pathname === '/api/admin/comment/stats') {
      res.end(JSON.stringify({ statusCode: 200, data: { pending: 2, approved: 10, spam: 1, total: 13 } }));
      return;
    }
    if (req.method === 'GET' && url.pathname === '/api/admin/meta') {
      res.end(JSON.stringify({ statusCode: 200, data: { version: '2.1.2', enableComment: 'true' } }));
      return;
    }
    if (req.method === 'POST' && url.pathname === '/api/admin/category') {
      res.end(JSON.stringify({ statusCode: 200 }));
      return;
    }
    if (req.method === 'PUT' && url.pathname === '/api/admin/category/AI') {
      res.end(JSON.stringify({ statusCode: 200 }));
      return;
    }
    if (req.method === 'DELETE' && url.pathname === '/api/admin/category/AI') {
      res.end(JSON.stringify({ statusCode: 200 }));
      return;
    }
    if (req.method === 'PUT' && url.pathname === '/api/admin/category') {
      res.end(JSON.stringify({ statusCode: 200 }));
      return;
    }
    if (req.method === 'POST' && url.pathname === '/api/admin/category/init-sort') {
      res.end(JSON.stringify({ statusCode: 200, message: 'Category sort initialized' }));
      return;
    }
    if (req.method === 'POST' && url.pathname === '/api/admin/tag/sync') {
      res.end(JSON.stringify({ statusCode: 200, message: 'Tags synced' }));
      return;
    }
    if (req.method === 'PUT' && url.pathname === '/api/admin/tag/old-tag') {
      res.end(JSON.stringify({ statusCode: 200, data: { renamedTo: url.searchParams.get('value') } }));
      return;
    }
    if (req.method === 'DELETE' && url.pathname === '/api/admin/tag/old-tag') {
      res.end(JSON.stringify({ statusCode: 200, data: { message: 'Deleted', total: 1 } }));
      return;
    }
    if (req.method === 'GET' && url.pathname === '/api/admin/meta/about') {
      res.end(JSON.stringify({ statusCode: 200, data: { content: '# Existing About' } }));
      return;
    }
    if (req.method === 'PUT' && url.pathname === '/api/admin/meta/about') {
      res.end(JSON.stringify({ statusCode: 200, data: { content: body.content } }));
      return;
    }
    if (req.method === 'GET' && url.pathname === '/api/admin/meta/link') {
      res.end(JSON.stringify({ statusCode: 200, data: [{ name: 'Friend', url: 'https://example.com' }] }));
      return;
    }
    if (req.method === 'PUT' && url.pathname === '/api/admin/meta/link') {
      res.end(JSON.stringify({ statusCode: 200, data: { name: body.name, url: body.url } }));
      return;
    }
    if (req.method === 'DELETE' && url.pathname === '/api/admin/meta/link/Friend') {
      res.end(JSON.stringify({ statusCode: 200, data: { deleted: true } }));
      return;
    }
    if (req.method === 'GET' && url.pathname === '/api/admin/meta/menu') {
      res.end(JSON.stringify({ statusCode: 200, data: { data: [{ id: 0, name: 'Home', value: '/', level: 0 }] } }));
      return;
    }
    if (req.method === 'PUT' && url.pathname === '/api/admin/meta/menu') {
      res.end(JSON.stringify({ statusCode: 200 }));
      return;
    }
    if (req.method === 'POST' && url.pathname === '/api/admin/meta/menu/reset') {
      res.end(JSON.stringify({ statusCode: 200, data: 'Menus reset' }));
      return;
    }
    if (req.method === 'POST' && url.pathname === '/api/admin/comment/9/reply') {
      res.end(JSON.stringify({ statusCode: 200, data: { id: 10, content: body.content } }));
      return;
    }
    if (req.method === 'GET' && url.pathname === '/api/admin/search/all') {
      res.end(
        JSON.stringify({
          statusCode: 200,
          data: {
            total: 2,
            mode: 'hybrid',
            semanticEnabled: true,
            pgvectorAvailable: true,
            data: [
              {
                id: 42,
                type: 'article',
                pathname: 'pgvector-notes',
                title: 'pgvector Hybrid Notes',
                heading: 'HNSW Tuning',
                headingAnchor: 'HNSW Tuning',
                snippet: 'Use halfvec HNSW index for semantic recall.',
                matchType: 'hybrid',
                score: 0.032,
              },
              {
                id: 7,
                type: 'document',
                title: 'Private Architecture Memo',
                snippet: 'Internal memo about vector chunks.',
                matchType: 'semantic',
                score: 0.016,
              },
            ],
            requestedValue: url.searchParams.get('value'),
            requestedType: url.searchParams.get('type'),
            requestedMode: url.searchParams.get('mode'),
            requestedLimit: url.searchParams.get('limit'),
          },
        }),
      );
      return;
    }

    res.statusCode = 404;
    res.end(JSON.stringify({ statusCode: 404, message: `Unhandled ${req.method} ${url.pathname}` }));
  });

  try {
    const client = new VanBlogClient({ baseUrl: mock.baseUrl, token: 'full-scope-token' });
    const handle = createJsonRpcHandler({ client });
    const callRaw = async (name, args = {}) =>
      handle({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name, arguments: args },
      });
    const call = async (name, args = {}) => {
      const res = await callRaw(name, args);
      assert.notEqual(res.result.isError, true, `${name} failed: ${res.result.content[0].text}`);
      assert.equal(typeof res.result.content[0].text, 'string');
      return JSON.parse(res.result.content[0].text);
    };

    assert.deepEqual(await call('delete_draft', { id: 7 }), { acknowledged: true });
    assert.deepEqual(await call('convert_draft_to_document', { id: 7, libraryId: 1 }), {
      id: 101,
      library_id: 1,
    });
    assert.deepEqual(await call('update_moment', { id: 5, content: 'updated' }), {
      id: 5,
      content: 'updated',
    });
    assert.deepEqual(await call('delete_moment', { id: 5 }), { success: true });
    assert.deepEqual(await call('list_images', { all: true }), [
      { sign: 'abc', realPath: '/static/img/a.webp' },
    ]);
    assert.deepEqual(await call('list_images', { page: 1, pageSize: 10 }), {
      total: 1,
      data: [{ sign: 'abc', realPath: '/static/img/a.webp' }],
    });
    assert.deepEqual(await call('list_document_libraries'), [{ id: 1, title: 'Notes', type: 'library' }]);
    assert.deepEqual(await call('get_document_tree', { library_id: 1 }), [
      { id: 1, children: [{ id: 12, title: 'Note' }] },
    ]);
    assert.deepEqual(
      await call('create_document', { title: 'Note', type: 'document', library_id: 1, content: 'hello' }),
      { id: 12, title: 'Note', type: 'document', library_id: 1, content: 'hello' },
    );
    assert.deepEqual(await call('update_document', { id: 12, content: 'v2' }), {
      acknowledged: true,
      content: 'v2',
    });
    assert.deepEqual(await call('move_document', { id: 12, target_library_id: 2 }), {
      acknowledged: true,
      target_library_id: 2,
    });
    assert.deepEqual(await call('convert_document_to_draft', { id: 12, category: 'Tech' }), {
      id: 88,
      category: 'Tech',
    });
    assert.equal(await call('delete_document', { id: 12 }), true);
    assert.deepEqual(await call('get_comment_stats'), { pending: 2, approved: 10, spam: 1, total: 13 });
    assert.deepEqual(await call('reply_comment', { id: 9, content: 'Thanks!' }), {
      id: 10,
      content: 'Thanks!',
    });
    assert.deepEqual(await call('get_site_meta'), { version: '2.1.2', enableComment: 'true' });
    assert.deepEqual(
      await call('hybrid_search_blog', {
        query: 'pgvector HNSW',
        mode: 'hybrid',
        type: 'article',
        limit: 8,
      }),
      {
        total: 2,
        mode: 'hybrid',
        semanticEnabled: true,
        pgvectorAvailable: true,
        data: [
          {
            id: 42,
            type: 'article',
            pathname: 'pgvector-notes',
            title: 'pgvector Hybrid Notes',
            heading: 'HNSW Tuning',
            headingAnchor: 'HNSW Tuning',
            snippet: 'Use halfvec HNSW index for semantic recall.',
            matchType: 'hybrid',
            score: 0.032,
          },
          {
            id: 7,
            type: 'document',
            title: 'Private Architecture Memo',
            snippet: 'Internal memo about vector chunks.',
            matchType: 'semantic',
            score: 0.016,
          },
        ],
        requestedValue: 'pgvector HNSW',
        requestedType: 'article',
        requestedMode: 'hybrid',
        requestedLimit: '8',
      },
    );

    // Void backend endpoints without `data` still produce valid TextContent JSON strings.
    assert.deepEqual(await call('manage_category', { action: 'create', name: 'AI' }), { ok: true });
    assert.deepEqual(await call('manage_category', { action: 'update', name: 'AI', sort: 2 }), {
      ok: true,
    });
    assert.deepEqual(await call('manage_category', { action: 'delete', name: 'AI' }), { ok: true });
    assert.deepEqual(
      await call('manage_category', { action: 'sort', categories: [{ name: 'AI', sort: 1 }] }),
      { ok: true },
    );
    assert.deepEqual(await call('manage_category', { action: 'init_sort' }), {
      ok: true,
      message: 'Category sort initialized',
    });
    assert.deepEqual(await call('manage_tag', { action: 'sync' }), {
      ok: true,
      message: 'Tags synced',
    });
    assert.deepEqual(await call('manage_tag', { action: 'rename', name: 'old-tag', newName: 'new-tag' }), {
      renamedTo: 'new-tag',
    });
    assert.deepEqual(await call('manage_tag', { action: 'delete', name: 'old-tag' }), {
      message: 'Deleted',
      total: 1,
    });
    assert.deepEqual(await call('get_about'), { content: '# Existing About' });
    assert.deepEqual(await call('update_about', { content: '# About' }), { content: '# About' });
    assert.deepEqual(await call('manage_links', { action: 'list' }), [
      { name: 'Friend', url: 'https://example.com' },
    ]);
    assert.deepEqual(
      await call('manage_links', { action: 'upsert', name: 'Friend', url: 'https://example.com' }),
      { name: 'Friend', url: 'https://example.com' },
    );
    assert.deepEqual(await call('manage_links', { action: 'delete', name: 'Friend' }), {
      deleted: true,
    });
    assert.deepEqual(await call('manage_menus', { action: 'get' }), {
      data: [{ id: 0, name: 'Home', value: '/', level: 0 }],
    });
    assert.deepEqual(
      await call('manage_menus', {
        action: 'update',
        data: [
          {
            id: 0,
            name: 'Home',
            value: '/',
            level: 0,
            children: [{ id: 1, name: 'Sub', value: '/sub', level: 1 }],
          },
        ],
      }),
      { ok: true },
    );
    assert.equal(await call('manage_menus', { action: 'reset' }), 'Menus reset');

    // Schema validation, path-segment traversal protection, and protocol error edges.
    const missingAboutContent = await callRaw('update_about', {});
    assert.equal(missingAboutContent.result.isError, true);
    assert.match(missingAboutContent.result.content[0].text, /content is required/);

    const badAboutType = await callRaw('update_about', { content: 123 });
    assert.equal(badAboutType.result.isError, true);
    assert.match(badAboutType.result.content[0].text, /must be of type string/);

    const badMenuChildren = await callRaw('manage_menus', {
      action: 'update',
      data: [{ id: 0, name: 'Home', value: '/', level: 0, children: {} }],
    });
    assert.equal(badMenuChildren.result.isError, true);
    assert.match(badMenuChildren.result.content[0].text, /children must be of type array/);

    const badBoolean = await callRaw('list_images', { all: 'false' });
    assert.equal(badBoolean.result.isError, true);
    assert.match(badBoolean.result.content[0].text, /must be of type boolean/);

    const extraProp = await callRaw('get_site_meta', { unexpected: true });
    assert.equal(extraProp.result.isError, true);
    assert.match(extraProp.result.content[0].text, /Unknown property "unexpected"/);

    const traversalArticle = await callRaw('get_article', { idOrPathname: '..' });
    assert.equal(traversalArticle.result.isError, true);
    assert.match(traversalArticle.result.content[0].text, /single path segment/);

    const traversalTag = await callRaw('manage_tag', { action: 'delete', name: 'a/b' });
    assert.equal(traversalTag.result.isError, true);
    assert.match(traversalTag.result.content[0].text, /single path segment/);

    const badSearchMode = await callRaw('hybrid_search_blog', { query: 'test', mode: 'invalid' });
    assert.equal(badSearchMode.result.isError, true);
    assert.match(badSearchMode.result.content[0].text, /must be one of/);

    const blankSearchQuery = await callRaw('hybrid_search_blog', { query: '   ' });
    assert.equal(blankSearchQuery.result.isError, true);
    assert.match(blankSearchQuery.result.content[0].text, /query must be a non-empty string/);

    const arrayArgsRes = await handle({
      jsonrpc: '2.0',
      id: 99,
      method: 'tools/call',
      params: { name: 'verify_token', arguments: [] },
    });
    assert.equal(arrayArgsRes.error.code, -32602);
  } finally {
    await mock.close();
  }
});

test('MCP server handles invalid requests, unknown methods/tools, and missing resource uris cleanly', async () => {
  const client = new VanBlogClient({
    baseUrl: 'http://127.0.0.1:3000',
    token: 'test-token',
    fetchImpl: async () => new Response('{}'),
  });
  const handle = createJsonRpcHandler({ client });

  const badReq = await handle([]);
  assert.equal(badReq.error.code, -32600);

  const unknownMethod = await handle({ jsonrpc: '2.0', id: 1, method: 'unknown/method' });
  assert.equal(unknownMethod.error.code, -32601);

  const missingUri = await handle({ jsonrpc: '2.0', id: 2, method: 'resources/read', params: {} });
  assert.equal(missingUri.error.code, -32602);

  const unknownTool = await handle({
    jsonrpc: '2.0',
    id: 3,
    method: 'tools/call',
    params: { name: 'nonexistent_tool', arguments: {} },
  });
  assert.equal(unknownTool.result.isError, true);
  assert.match(unknownTool.result.content[0].text, /Unknown tool/);
});

test('MCP resources/list and resources/read expose docs/README.md, architecture, knowledge, and ai skills', async () => {
  const client = new VanBlogClient({
    baseUrl: 'http://127.0.0.1:3000',
    token: 'test-token',
    fetchImpl: async () => new Response('{}'),
  });
  const handle = createJsonRpcHandler({ client });

  const listRes = await handle({ jsonrpc: '2.0', id: 1, method: 'resources/list' });
  const uris = listRes.result.resources.map((r) => r.uri);

  assert.ok(uris.includes('vanblog://docs/README.md'));
  assert.ok(uris.includes('vanblog://docs/architecture/overview.md'));
  assert.ok(uris.includes('vanblog://docs/architecture/security.md'));
  assert.ok(uris.includes('vanblog://docs/knowledge/pipeline.md'));
  assert.ok(uris.includes('vanblog://docs/ai/mcp.md'));
  assert.ok(uris.includes('vanblog://docs/ai/skills/vanblog-comment-patrol/SKILL.md'));
  assert.ok(uris.includes('vanblog://docs/ai/skills/vanblog-pipeline-author/SKILL.md'));
  assert.ok(uris.includes('vanblog://docs/ai/skills/vanblog-article-maintenance/SKILL.md'));

  const readRes = await handle({
    jsonrpc: '2.0',
    id: 2,
    method: 'resources/read',
    params: { uri: 'vanblog://docs/knowledge/pipeline.md' },
  });
  assert.equal(readRes.result.contents.length, 1);
  assert.equal(readRes.result.contents[0].mimeType, 'text/markdown');
  assert.match(readRes.result.contents[0].text, /beforeUpdateArticle/);

  const traversalRes = await handle({
    jsonrpc: '2.0',
    id: 3,
    method: 'resources/read',
    params: { uri: 'vanblog://docs/../package.json' },
  });
  assert.equal(traversalRes.error.code, -32002);
});

test('vanblog-mcp binary responds cleanly to stdio initialize and tools/list, and fails fast without credentials', async () => {
  const binPath = path.resolve(import.meta.dirname, '../bin/vanblog-mcp.mjs');

  const missingCredsExit = await new Promise((resolve) => {
    const child = spawn(process.execPath, [binPath], {
      env: { PATH: process.env.PATH },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stderr = '';
    child.stderr.on('data', (d) => {
      stderr += d.toString('utf8');
    });
    child.on('exit', (code) => resolve({ code, stderr }));
  });
  assert.equal(missingCredsExit.code, 1);
  assert.match(missingCredsExit.stderr, /VANBLOG_URL/);

  const stdioRes = await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [binPath], {
      env: { PATH: process.env.PATH, VANBLOG_URL: 'http://127.0.0.1:18080', VANBLOG_TOKEN: 'tok' },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => {
      stdout += d.toString('utf8');
    });
    child.stderr.on('data', (d) => {
      stderr += d.toString('utf8');
    });
    child.on('error', reject);
    child.on('exit', (code) => resolve({ code, stdout, stderr }));

    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize' })}\n`);
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' })}\n`);
    child.stdin.end();
  });
  assert.equal(stdioRes.code, 0, stdioRes.stderr);
  const messages = stdioRes.stdout
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));
  assert.equal(messages.length, 2);
  assert.equal(messages[0].result.serverInfo.name, 'vanblog-mcp');
  assert.equal(messages[1].result.tools.length, TOOL_DEFINITIONS.length);
});

test('docs/ai/mcp.md stays in sync with TOOL_DEFINITIONS', async () => {
  const mcpDocPath = path.resolve(import.meta.dirname, '../../../docs/ai/mcp.md');
  const mcpDoc = await fs.readFile(mcpDocPath, 'utf8');

  const documentedTools = [];
  for (const line of mcpDoc.split('\n')) {
    const match = line.match(/^\|\s*[^|]+\s*\|\s*`([a-z0-9_]+)`\s*\|/);
    if (match) {
      documentedTools.push(match[1]);
    }
  }

  const registeredTools = TOOL_DEFINITIONS.map((tool) => tool.name).sort();
  assert.deepEqual([...documentedTools].sort(), registeredTools);
  const toolCountHeadingMatch = mcpDoc.match(/^##\s+4\.[^\n]*\((\d+)[^)]*\)/m) || mcpDoc.match(/^##\s+4\.[^\n]*\uFF08(\d+)/m);
  assert.ok(toolCountHeadingMatch, 'docs/ai/mcp.md section 4 heading should include the tool count');
  assert.equal(Number(toolCountHeadingMatch[1]), TOOL_DEFINITIONS.length);
});

test('MCP tools support preview_public_mask, pipeline read/draft tools, and nav toolbox management', async () => {
  const mock = await startMockServer(async ({ req, res, url, rawBody }) => {
    res.setHeader('Content-Type', 'application/json');
    const body = rawBody.length ? JSON.parse(rawBody.toString('utf8')) : null;

    if (req.method === 'GET' && url.pathname === '/api/admin/token/verify') {
      res.end(
        JSON.stringify({
          statusCode: 200,
          data: { valid: true, scopes: ['admin:full'] },
        }),
      );
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/admin/setting/public-mask/preview') {
      assert.deepEqual(body, { text: 'Contact me at alice@example.com' });
      res.end(
        JSON.stringify({
          statusCode: 200,
          data: {
            masked: 'Contact me at [email]',
            hits: [{ rule: 'email', match: 'alice@example.com' }],
            errors: [],
          },
        }),
      );
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/admin/pipeline') {
      res.end(
        JSON.stringify({
          statusCode: 200,
          data: [{ id: 1, name: 'draft-hook', eventName: 'afterUpdateArticle', enabled: false }],
        }),
      );
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/admin/pipeline/config') {
      res.end(
        JSON.stringify({
          statusCode: 200,
          data: [{ eventName: 'afterUpdateArticle', passive: true }],
        }),
      );
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/admin/pipeline/3') {
      res.end(
        JSON.stringify({
          statusCode: 200,
          data: { id: 3, name: 'draft-hook', enabled: false, script: 'console.log(input)' },
        }),
      );
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/admin/log') {
      assert.equal(url.searchParams.get('event'), 'runPipeline');
      assert.equal(url.searchParams.get('page'), '2');
      assert.equal(url.searchParams.get('pageSize'), '10');
      res.end(
        JSON.stringify({
          statusCode: 200,
          data: { data: [{ pipelineId: 3, status: 'success' }], total: 1 },
        }),
      );
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/admin/pipeline') {
      assert.equal(body.enabled, false);
      res.end(JSON.stringify({ statusCode: 200, data: { id: 4, ...body } }));
      return;
    }

    if (req.method === 'PUT' && url.pathname === '/api/admin/pipeline/4') {
      assert.equal(Object.prototype.hasOwnProperty.call(body, 'enabled'), false);
      res.end(JSON.stringify({ statusCode: 200, data: { id: 4, enabled: false, ...body } }));
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/admin/nav-category') {
      res.end(
        JSON.stringify({
          statusCode: 200,
          data: {
            categories: [{ _id: 'cat-1', name: 'Dev', sort: 1 }],
            total: 1,
            page: Number(url.searchParams.get('page') || 1),
            pageSize: Number(url.searchParams.get('pageSize') || 20),
          },
        }),
      );
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/admin/nav-category') {
      res.end(JSON.stringify({ statusCode: 200, data: { _id: 'cat-uuid-1', ...body } }));
      return;
    }

    if (req.method === 'PUT' && url.pathname === '/api/admin/nav-category/cat-uuid-1') {
      res.end(JSON.stringify({ statusCode: 200, data: { _id: 'cat-uuid-1', ...body } }));
      return;
    }

    if (req.method === 'DELETE' && url.pathname === '/api/admin/nav-category/cat-uuid-1') {
      res.end(JSON.stringify({ statusCode: 200, message: 'Category deleted' }));
      return;
    }

    if (req.method === 'PUT' && url.pathname === '/api/admin/nav-category/sort/update') {
      res.end(JSON.stringify({ statusCode: 200, message: 'Sort updated' }));
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/admin/nav-tool') {
      res.end(
        JSON.stringify({
          statusCode: 200,
          data: [{ _id: 'tool-1', name: 'MDN', categoryId: url.searchParams.get('categoryId') }],
        }),
      );
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/admin/nav-tool') {
      res.end(JSON.stringify({ statusCode: 200, data: { _id: 'tool-uuid-1', ...body } }));
      return;
    }

    if (req.method === 'PUT' && url.pathname === '/api/admin/nav-tool/tool-uuid-1') {
      res.end(JSON.stringify({ statusCode: 200, data: { _id: 'tool-uuid-1', ...body } }));
      return;
    }

    if (req.method === 'DELETE' && url.pathname === '/api/admin/nav-tool/tool-uuid-1') {
      res.end(JSON.stringify({ statusCode: 200, message: 'Tool deleted' }));
      return;
    }

    if (req.method === 'PUT' && url.pathname === '/api/admin/nav-tool/sort/update') {
      res.end(JSON.stringify({ statusCode: 200, message: 'Sort updated' }));
      return;
    }

    res.statusCode = 404;
    res.end(JSON.stringify({ statusCode: 404, message: `Unhandled ${req.method} ${url.pathname}` }));
  });

  try {
    const client = new VanBlogClient({ baseUrl: mock.baseUrl, token: 'p1-p2-token' });
    const handle = createJsonRpcHandler({ client });
    const callRaw = async (name, args = {}) =>
      handle({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name, arguments: args },
      });
    const call = async (name, args = {}) => {
      const res = await callRaw(name, args);
      assert.notEqual(res.result.isError, true, `${name} failed: ${res.result.content[0].text}`);
      return JSON.parse(res.result.content[0].text);
    };

    // Client-level defense-in-depth checks on pipeline enabled flags.
    const directCreated = await client.createPipelineDraft({
      name: 'forced-disabled',
      eventName: 'afterUpdateArticle',
      script: 'console.log(1)',
      enabled: true,
    });
    assert.equal(directCreated.enabled, false);

    const directUpdated = await client.updatePipelineDraft(4, {
      name: 'still-disabled',
      enabled: true,
    });
    assert.equal(directUpdated.enabled, false);

    assert.deepEqual(
      await call('preview_public_mask', { text: 'Contact me at alice@example.com' }),
      {
        masked: 'Contact me at [email]',
        hits: [{ rule: 'email', match: 'alice@example.com' }],
        errors: [],
      },
    );

    const unknownPreviewSetting = await callRaw('preview_public_mask', {
      text: 'abc',
      setting: { enabled: false },
    });
    assert.equal(unknownPreviewSetting.result.isError, true);
    assert.match(unknownPreviewSetting.result.content[0].text, /Unknown property "setting"/);

    assert.equal((await call('list_pipelines')).length, 1);
    assert.equal((await call('get_pipeline_config'))[0].eventName, 'afterUpdateArticle');
    assert.equal((await call('get_pipeline', { id: 3 })).id, 3);
    assert.deepEqual(await call('list_pipeline_logs', { page: 2, pageSize: 10 }), {
      data: [{ pipelineId: 3, status: 'success' }],
      total: 1,
    });
    assert.deepEqual(
      await call('create_pipeline_draft', {
        name: 'notify-hook',
        eventName: 'afterUpdateArticle',
        script: 'console.log(input.id)',
        description: 'Notify on article update',
        deps: ['zod'],
      }),
      {
        id: 4,
        name: 'notify-hook',
        eventName: 'afterUpdateArticle',
        script: 'console.log(input.id)',
        description: 'Notify on article update',
        deps: ['zod'],
        enabled: false,
      },
    );
    assert.deepEqual(
      await call('update_pipeline_draft', {
        id: 4,
        script: 'console.log(input.title)',
      }),
      {
        id: 4,
        enabled: false,
        script: 'console.log(input.title)',
      },
    );

    const rejectEnableProp = await callRaw('create_pipeline_draft', {
      name: 'bad',
      eventName: 'afterUpdateArticle',
      script: 'console.log(1)',
      enabled: true,
    });
    assert.equal(rejectEnableProp.result.isError, true);
    assert.match(rejectEnableProp.result.content[0].text, /Unknown property "enabled"/);

    const rejectUpdateEnableProp = await callRaw('update_pipeline_draft', {
      id: 4,
      enabled: true,
    });
    assert.equal(rejectUpdateEnableProp.result.isError, true);
    assert.match(rejectUpdateEnableProp.result.content[0].text, /Unknown property "enabled"/);

    const emptyDraftUpdate = await callRaw('update_pipeline_draft', { id: 4 });
    assert.equal(emptyDraftUpdate.result.isError, true);
    assert.match(emptyDraftUpdate.result.content[0].text, /At least one of name, eventName/);

    assert.equal(
      (await call('manage_nav_categories', { action: 'list', page: 1, pageSize: 10 })).total,
      1,
    );
    assert.equal(
      (await call('manage_nav_categories', { action: 'create', name: 'Dev', sort: 1 }))._id,
      'cat-uuid-1',
    );
    assert.equal(
      (
        await call('manage_nav_categories', {
          action: 'update',
          id: 'cat-uuid-1',
          name: 'Developer',
        })
      ).name,
      'Developer',
    );
    assert.deepEqual(
      await call('manage_nav_categories', {
        action: 'sort',
        categories: [{ id: 'cat-uuid-1', sort: 2 }],
      }),
      { ok: true, message: 'Sort updated' },
    );
    assert.deepEqual(
      await call('manage_nav_categories', { action: 'delete', id: 'cat-uuid-1' }),
      { ok: true, message: 'Category deleted' },
    );

    const navCategoryTraversal = await callRaw('manage_nav_categories', {
      action: 'delete',
      id: '../etc',
    });
    assert.equal(navCategoryTraversal.result.isError, true);
    assert.match(navCategoryTraversal.result.content[0].text, /single path segment/);

    assert.deepEqual(
      await call('manage_nav_tools', { action: 'list', categoryId: 'cat-uuid-1' }),
      [{ _id: 'tool-1', name: 'MDN', categoryId: 'cat-uuid-1' }],
    );
    assert.equal(
      (
        await call('manage_nav_tools', {
          action: 'create',
          name: 'MDN',
          url: 'https://developer.mozilla.org',
          categoryId: 'cat-uuid-1',
          useCustomIcon: false,
        })
      )._id,
      'tool-uuid-1',
    );
    assert.equal(
      (
        await call('manage_nav_tools', {
          action: 'update',
          id: 'tool-uuid-1',
          description: 'Docs',
        })
      ).description,
      'Docs',
    );
    assert.deepEqual(
      await call('manage_nav_tools', {
        action: 'sort',
        tools: [{ id: 'tool-uuid-1', sort: 5 }],
      }),
      { ok: true, message: 'Sort updated' },
    );
    assert.deepEqual(
      await call('manage_nav_tools', { action: 'delete', id: 'tool-uuid-1' }),
      { ok: true, message: 'Tool deleted' },
    );

    const navToolTraversal = await callRaw('manage_nav_tools', {
      action: 'update',
      id: 'a/b',
      name: 'x',
    });
    assert.equal(navToolTraversal.result.isError, true);
    assert.match(navToolTraversal.result.content[0].text, /single path segment/);
  } finally {
    await mock.close();
  }
});

test('MCP article and draft tools pass valid contentFormat and reject invalid enum values', async () => {
  const recordedRequests = [];
  const mock = await startMockServer(async ({ req, res, url, rawBody }) => {
    res.setHeader('Content-Type', 'application/json');
    if (req.method === 'GET' && url.pathname === '/api/admin/token/verify') {
      res.end(JSON.stringify({ statusCode: 200, data: { valid: true, scopes: ['admin:full'] } }));
      return;
    }
    const body = rawBody.length ? JSON.parse(rawBody.toString('utf8')) : null;
    recordedRequests.push({ method: req.method, path: url.pathname, body });
    res.end(JSON.stringify({ statusCode: 200, data: { id: 77, ...(body || {}) } }));
  });

  try {
    const client = new VanBlogClient({ baseUrl: mock.baseUrl, token: 'fmt-token' });
    const handle = createJsonRpcHandler({ client });
    const callRaw = (name, args) =>
      handle({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } });

    const createArt = await callRaw('create_article', {
      title: 'HTML Post',
      category: 'Demos',
      content: '<h1>Hello</h1>',
      contentFormat: 'html',
      coverImage: '/static/img/work.png',
      summary: 'Interactive HTML showcase',
    });
    assert.notEqual(createArt.result.isError, true);

    const updateArt = await callRaw('update_article', {
      id: 77,
      content: '<h1>Updated</h1>',
      contentFormat: 'html',
      coverImage: null,
      summary: null,
    });
    assert.notEqual(updateArt.result.isError, true);

    const createDraft = await callRaw('create_draft', {
      title: 'HTML Draft',
      category: 'Demos',
      content: '<p>Draft</p>',
      contentFormat: 'html',
      coverImage: '/static/img/draft.png',
      summary: 'Draft work blurb',
    });
    assert.notEqual(createDraft.result.isError, true);

    const updateDraft = await callRaw('update_draft', {
      id: 77,
      contentFormat: 'markdown',
      coverImage: null,
    });
    assert.notEqual(updateDraft.result.isError, true);

    const publishDraft = await callRaw('publish_draft', {
      id: 77,
      coverImage: '/static/img/pub.png',
      summary: 'Published blurb',
    });
    assert.notEqual(publishDraft.result.isError, true);

    const invalidFormat = await callRaw('create_article', {
      title: 'Bad',
      category: 'Demos',
      contentFormat: 'richtext',
    });
    assert.equal(invalidFormat.result.isError, true);
    assert.match(invalidFormat.result.content[0].text, /contentFormat must be one of: markdown, html/);

    assert.equal(recordedRequests[0].body.contentFormat, 'html');
    assert.equal(recordedRequests[0].body.coverImage, '/static/img/work.png');
    assert.equal(recordedRequests[0].body.summary, 'Interactive HTML showcase');
    assert.equal(recordedRequests[1].body.contentFormat, 'html');
    assert.equal(recordedRequests[1].body.coverImage, null);
    assert.equal(recordedRequests[1].body.summary, null);
    assert.equal(recordedRequests[2].body.contentFormat, 'html');
    assert.equal(recordedRequests[2].body.coverImage, '/static/img/draft.png');
    assert.equal(recordedRequests[3].body.contentFormat, 'markdown');
    assert.equal(recordedRequests[3].body.coverImage, null);
    assert.equal(recordedRequests[4].body.coverImage, '/static/img/pub.png');
    assert.equal(recordedRequests[4].body.summary, 'Published blurb');
  } finally {
    await mock.close();
  }
});

test('MCP series tools manage series CRUD and atomic chapter bindings cleanly', async () => {
  const recordedRequests = [];
  const mock = await startMockServer(async ({ req, res, url, rawBody }) => {
    res.setHeader('Content-Type', 'application/json');
    if (req.method === 'GET' && url.pathname === '/api/admin/token/verify') {
      res.end(JSON.stringify({ statusCode: 200, data: { valid: true, scopes: ['admin:full'] } }));
      return;
    }
    const body = rawBody.length ? JSON.parse(rawBody.toString('utf8')) : null;
    recordedRequests.push({
      method: req.method,
      path: url.pathname,
      search: url.search,
      body,
    });
    res.end(JSON.stringify({ statusCode: 200, data: { id: 12, ...(body || {}) } }));
  });

  try {
    const client = new VanBlogClient({ baseUrl: mock.baseUrl, token: 'series-token' });
    const handle = createJsonRpcHandler({ client });
    const callRaw = (name, args) =>
      handle({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } });

    assert.notEqual(
      (await callRaw('list_series', { status: 'published', keyword: 'pg' })).result.isError,
      true,
    );
    assert.notEqual(
      (
        await callRaw('create_series', {
          slug: 'postgres-series',
          title: 'PostgreSQL Series',
          status: 'published',
        })
      ).result.isError,
      true,
    );
    assert.notEqual((await callRaw('get_series', { id: 12 })).result.isError, true);
    assert.notEqual(
      (await callRaw('update_series', { id: 12, title: 'Updated Series' })).result.isError,
      true,
    );
    assert.notEqual(
      (await callRaw('set_series_items', { id: 12, expectedVersion: 1, articleIds: [5, 2, 9] }))
        .result.isError,
      true,
    );
    assert.notEqual((await callRaw('delete_series', { id: 12 })).result.isError, true);

    assert.equal(recordedRequests[0].path, '/api/admin/series');
    assert.equal(recordedRequests[1].method, 'POST');
    assert.equal(recordedRequests[2].path, '/api/admin/series/12');
    assert.equal(recordedRequests[3].method, 'PATCH');
    assert.equal(recordedRequests[4].method, 'PUT');
    assert.equal(recordedRequests[4].path, '/api/admin/series/12/items');
    assert.deepEqual(recordedRequests[4].body, { expectedVersion: 1, articleIds: [5, 2, 9] });
    assert.equal(recordedRequests[5].method, 'DELETE');
  } finally {
    await mock.close();
  }
});

test('MCP annotates all tools, isolates purge_comment confirmation, filters tools/list by scope, and exposes analytics and article taxonomy fields', async () => {
  // 1. Every tool must define valid MCP annotations and an explicit scope mapping.
  assert.equal(TOOL_DEFINITIONS.length, 70);
  for (const tool of TOOL_DEFINITIONS) {
    assert.ok(tool.annotations && typeof tool.annotations === 'object', `${tool.name} missing annotations`);
    assert.equal(typeof tool.annotations.readOnlyHint, 'boolean', `${tool.name} readOnlyHint`);
    assert.equal(typeof tool.annotations.destructiveHint, 'boolean', `${tool.name} destructiveHint`);
    assert.equal(typeof tool.annotations.idempotentHint, 'boolean', `${tool.name} idempotentHint`);
    assert.equal(tool.annotations.openWorldHint, false, `${tool.name} openWorldHint`);
    assert.ok(
      Object.prototype.hasOwnProperty.call(TOOL_REQUIRED_SCOPES, tool.name),
      `${tool.name} missing scope entry`,
    );
  }
    // Tool annotations strictly classify reads, pure creates, overwrites/source-deletes, and non-idempotent mutations.
    assert.equal(TOOL_DEFINITIONS.find((t) => t.name === 'get_blog_analytics')?.annotations.readOnlyHint, true);
    assert.equal(TOOL_DEFINITIONS.find((t) => t.name === 'create_article')?.annotations.destructiveHint, false);
    assert.equal(TOOL_DEFINITIONS.find((t) => t.name === 'update_about')?.annotations.destructiveHint, true);
    assert.equal(TOOL_DEFINITIONS.find((t) => t.name === 'manage_menus')?.annotations.destructiveHint, true);
    assert.equal(TOOL_DEFINITIONS.find((t) => t.name === 'publish_draft')?.annotations.destructiveHint, true);
    assert.equal(TOOL_DEFINITIONS.find((t) => t.name === 'convert_draft_to_document')?.annotations.destructiveHint, true);
    assert.equal(TOOL_DEFINITIONS.find((t) => t.name === 'convert_document_to_draft')?.annotations.destructiveHint, true);
    assert.equal(TOOL_DEFINITIONS.find((t) => t.name === 'update_series')?.annotations.idempotentHint, false);
    assert.equal(TOOL_DEFINITIONS.find((t) => t.name === 'set_series_items')?.annotations.idempotentHint, false);
    assert.equal(TOOL_DEFINITIONS.find((t) => t.name === 'purge_comment')?.annotations.destructiveHint, true);

  // 2. Static scope filter helper respects least-privilege and admin:full.
  const readOnlyNames = filterToolsByScopes(['content:read']).map((t) => t.name);
  assert.ok(readOnlyNames.includes('verify_token'));
  assert.ok(readOnlyNames.includes('list_articles'));
  assert.ok(!readOnlyNames.includes('create_article'));
  assert.ok(!readOnlyNames.includes('get_blog_analytics'));
  assert.ok(!readOnlyNames.includes('preview_public_mask'));

  const analyticsNames = filterToolsByScopes(['content:read', 'analytics:read']).map((t) => t.name);
  assert.ok(analyticsNames.includes('get_blog_analytics'));
  assert.ok(analyticsNames.includes('get_welcome_insights'));
  assert.equal(filterToolsByScopes(['admin:full']).length, TOOL_DEFINITIONS.length);

  // 3. Handler tests: protocol negotiation, scoped tools/list caching, analytics tools, article categories/createdAt, purge_comment.
  let verifyCalls = 0;
  let verifyMode = 'scoped';
  const recordedRequests = [];
  const mock = await startMockServer(async ({ req, res, url, rawBody }) => {
    const body = rawBody.length ? JSON.parse(rawBody.toString('utf8')) : null;
    recordedRequests.push({
      method: req.method,
      path: url.pathname,
      search: url.search,
      body,
    });
    res.setHeader('Content-Type', 'application/json');

    if (req.method === 'GET' && url.pathname === '/api/admin/token/verify') {
      verifyCalls += 1;
      if (verifyMode === 'fail') {
        res.statusCode = 401;
        res.end(JSON.stringify({ statusCode: 401, message: 'Unauthorized' }));
        return;
      }
      res.end(
        JSON.stringify({
          statusCode: 200,
          data: {
            valid: true,
            tokenType: 'api',
            scopes: ['content:read', 'analytics:read', 'comment:moderate'],
          },
        }),
      );
      return;
    }

    if (req.method === 'DELETE' && url.pathname === '/api/admin/comment/8/purge') {
      res.end(JSON.stringify({ statusCode: 200, data: { purged: 1 } }));
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/admin/comment/batch') {
      res.end(JSON.stringify({ statusCode: 200, data: { updated: body.ids.length, failed: [] } }));
      return;
    }

    res.end(JSON.stringify({ statusCode: 200, data: { ok: true, ...(body || {}) } }));
  });

  try {
    const client = new VanBlogClient({ baseUrl: mock.baseUrl, token: 'scoped-tok' });
    const handle = createJsonRpcHandler({ client });

    // Protocol negotiation supports both 2025-03-26 and 2024-11-05 cleanly.
    const initNew = await handle({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2025-03-26' },
    });
    assert.equal(initNew.result.protocolVersion, '2025-03-26');
    const initUnknown = await handle({
      jsonrpc: '2.0',
      id: 2,
      method: 'initialize',
      params: { protocolVersion: '2099-01-01' },
    });
    assert.equal(initUnknown.result.protocolVersion, '2025-03-26');

    // First tools/list probes verify_token once and caches scoped tools.
    const list1 = await handle({ jsonrpc: '2.0', id: 3, method: 'tools/list' });
    const list2 = await handle({ jsonrpc: '2.0', id: 4, method: 'tools/list' });
    assert.equal(verifyCalls, 1);
    const listedNames = list1.result.tools.map((t) => t.name);
    assert.equal(listedNames.length, list2.result.tools.length);
    assert.ok(listedNames.includes('get_blog_analytics'));
    assert.ok(listedNames.includes('purge_comment'));
    assert.ok(!listedNames.includes('manage_category'));

    // Unfiltered mode & transient verify failure both return full TOOL_DEFINITIONS safely.
    const handleAll = createJsonRpcHandler({ client, filterByTokenScopes: false });
    const listAll = await handleAll({ jsonrpc: '2.0', id: 5, method: 'tools/list' });
    assert.equal(listAll.result.tools.length, TOOL_DEFINITIONS.length);

    verifyMode = 'fail';
    const handleFailFallback = createJsonRpcHandler({ client });
    const listFallback = await handleFailFallback({ jsonrpc: '2.0', id: 6, method: 'tools/list' });
    assert.equal(listFallback.result.tools.length, TOOL_DEFINITIONS.length);
    verifyMode = 'scoped';

    const callRaw = (name, args) =>
      handle({ jsonrpc: '2.0', id: 10, method: 'tools/call', params: { name, arguments: args } });
    const callAllRaw = (name, args) =>
      handleAll({ jsonrpc: '2.0', id: 11, method: 'tools/call', params: { name, arguments: args } });

    // Analytics tools query expected endpoints (permitted by granted analytics:read scope).
    await callRaw('get_blog_analytics', { tab: 'viewer', viewerDataNum: 10 });
    await callRaw('get_welcome_insights', { days: 14, limit: 8 });
    const analyticsReq = recordedRequests.find((r) => r.path === '/api/admin/analysis');
    assert.equal(analyticsReq.search, '?tab=viewer&viewerDataNum=10');
    const insightsReq = recordedRequests.find((r) => r.path === '/api/admin/welcome/insights');
    assert.equal(insightsReq.search, '?days=14&limit=8');

    // Scoped handle blocks out-of-scope tools/call client-side before sending backend requests.
    const reqCountBeforeScopeBlock = recordedRequests.length;
    const blockedCreate = await callRaw('create_article', {
      title: 'Blocked',
      category: 'Backend',
    });
    assert.equal(blockedCreate.result.isError, true);
    assert.match(blockedCreate.result.content[0].text, /not permitted for the current API token scope/);
    assert.equal(recordedRequests.length, reqCountBeforeScopeBlock);

    // Article tools normalize valid createdAt timestamps, forward categories, and reject invalid dates or draft categories.
    await callAllRaw('create_article', {
      title: 'Backfilled Multi-Category Post',
      category: 'Backend',
      categories: ['Backend', 'PostgreSQL'],
      createdAt: '2025-05-01T18:00:00+08:00',
    });
    await callAllRaw('update_article', {
      id: 42,
      categories: ['Backend', 'Architecture'],
    });
    await callAllRaw('create_article', {
      title: 'Year 0001 Boundary Post',
      category: 'Backend',
      createdAt: '0001-01-01T00:00:00Z',
    });
    await callAllRaw('create_article', {
      title: 'Year 0099 Boundary Post',
      category: 'Backend',
      createdAt: '0099-12-31T23:59:59Z',
    });
    const postArticles = recordedRequests.filter((r) => r.method === 'POST' && r.path === '/api/admin/article');
    assert.deepEqual(postArticles[0].body.categories, ['Backend', 'PostgreSQL']);
    assert.equal(postArticles[0].body.createdAt, '2025-05-01T10:00:00.000Z');
    assert.equal(postArticles[1].body.createdAt, '0001-01-01T00:00:00.000Z');
    assert.equal(postArticles[2].body.createdAt, '0099-12-31T23:59:59.000Z');
    const putArt = recordedRequests.find((r) => r.method === 'PUT' && r.path === '/api/admin/article/42');
    assert.deepEqual(putArt.body.categories, ['Backend', 'Architecture']);

    const reqCountBeforeRejections = recordedRequests.length;
    const badDateNonIso = await callAllRaw('create_article', {
      title: 'Invalid Date',
      category: 'Backend',
      createdAt: 'not-a-date',
    });
    assert.equal(badDateNonIso.result.isError, true);
    const badDateOverflow = await callAllRaw('create_article', {
      title: 'Calendar Overflow',
      category: 'Backend',
      createdAt: '2025-02-30T10:00:00.000Z',
    });
    assert.equal(badDateOverflow.result.isError, true);
    const rejectedDraftCategories = await callAllRaw('update_draft', {
      id: 77,
      categories: ['Backend', 'Architecture'],
    });
    assert.equal(rejectedDraftCategories.result.isError, true);
    assert.match(rejectedDraftCategories.result.content[0].text, /Unknown property "categories"/);

    // purge_comment and moderate_comment enforce confirm: true and strict id/ids mutual exclusion before sending requests.
    const rejectedModPurge = await callRaw('moderate_comment', { id: 8, action: 'purge' });
    assert.equal(rejectedModPurge.result.isError, true);
    const rejectedModMixedIds = await callRaw('moderate_comment', { id: 8, ids: [], action: 'delete' });
    assert.equal(rejectedModMixedIds.result.isError, true);
    const rejectedMissingConfirm = await callRaw('purge_comment', { id: 8, confirm: false });
    assert.equal(rejectedMissingConfirm.result.isError, true);
    const rejectedPurgeMixedEmptyIds = await callRaw('purge_comment', { id: 8, ids: [], confirm: true });
    assert.equal(rejectedPurgeMixedEmptyIds.result.isError, true);
    const rejectedPurgeEmptyIds = await callRaw('purge_comment', { ids: [], confirm: true });
    assert.equal(rejectedPurgeEmptyIds.result.isError, true);
    assert.equal(recordedRequests.length, reqCountBeforeRejections);

    const singlePurge = await callRaw('purge_comment', { id: 8, confirm: true });
    assert.notEqual(singlePurge.result.isError, true);
    assert.deepEqual(JSON.parse(singlePurge.result.content[0].text), { purged: 1 });

    const batchPurge = await callRaw('purge_comment', { ids: [8, 9], confirm: true });
    assert.notEqual(batchPurge.result.isError, true);
    const batchReq = recordedRequests.find((r) => r.path === '/api/admin/comment/batch');
    assert.deepEqual(batchReq.body, { action: 'purge', ids: [8, 9] });
  } finally {
    await mock.close();
  }
});


test('uploadImage enforces VANBLOG_MCP_UPLOAD_ROOT via fs.realpath against path traversal and symlink escapes and enforces MAX_UPLOAD_BYTES', async () => {
  assert.equal(MAX_UPLOAD_BYTES, 20 * 1024 * 1024);

  const baseTemp = await fs.mkdtemp(path.join(os.tmpdir(), 'vanblog-mcp-upload-sec-'));
  const allowedRoot = path.join(baseTemp, 'allowed');
  const allowedRoot2 = path.join(baseTemp, 'allowed-extra');
  const siblingPrefixDir = path.join(baseTemp, 'allowed2');
  const outsideDir = path.join(baseTemp, 'outside');
  const nestedAllowedDir = path.join(allowedRoot, 'nested');

  await fs.mkdir(nestedAllowedDir, { recursive: true });
  await fs.mkdir(allowedRoot2, { recursive: true });
  await fs.mkdir(siblingPrefixDir, { recursive: true });
  await fs.mkdir(outsideDir, { recursive: true });

  const pngHeader = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13]);
  const validInRoot = path.join(allowedRoot, 'ok.png');
  const validNested = path.join(nestedAllowedDir, 'deep.png');
  const validDotDotName = path.join(allowedRoot, '..valid.png');
  const validInRoot2 = path.join(allowedRoot2, 'second.png');
  const validTargetInside = path.join(nestedAllowedDir, 'target.png');
  const validSymlinkInside = path.join(allowedRoot, 'alias.png');
  const secretTxtInside = path.join(allowedRoot, 'secret.txt');
  const disguisedSymlinkInside = path.join(allowedRoot, 'disguised.png');
  const dirWithPngExt = path.join(allowedRoot, 'folder.png');
  const outsideImg = path.join(outsideDir, 'secret.png');
  const siblingPrefixImg = path.join(siblingPrefixDir, 'sibling.png');
  const symlinkEscapeFile = path.join(allowedRoot, 'escape.png');
  const symlinkEscapeDir = path.join(allowedRoot, 'linked-outside');
  const oversizedImg = path.join(allowedRoot, 'oversized.png');
  const exactLimitImg = path.join(allowedRoot, 'exact.png');

  await fs.writeFile(validInRoot, pngHeader);
  await fs.writeFile(validNested, pngHeader);
  await fs.writeFile(validDotDotName, pngHeader);
  await fs.writeFile(validInRoot2, pngHeader);
  await fs.writeFile(validTargetInside, pngHeader);
  await fs.symlink(validTargetInside, validSymlinkInside);
  await fs.writeFile(secretTxtInside, 'not-an-image');
  await fs.symlink(secretTxtInside, disguisedSymlinkInside);
  await fs.mkdir(dirWithPngExt);
  await fs.writeFile(outsideImg, pngHeader);
  await fs.writeFile(siblingPrefixImg, pngHeader);
  await fs.symlink(outsideImg, symlinkEscapeFile);
  await fs.symlink(outsideDir, symlinkEscapeDir);
  await fs.writeFile(exactLimitImg, Buffer.alloc(64, 1));
  await fs.writeFile(oversizedImg, Buffer.alloc(65, 1));

  let uploadCalls = 0;
  const mock = await startMockServer(async ({ res }) => {
    uploadCalls += 1;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ statusCode: 200, data: { src: '/static/img/ok.webp', isNew: true } }));
  });

  const prevUploadRoot = process.env.VANBLOG_MCP_UPLOAD_ROOT;
  const prevMcpMaxBytes = process.env.VANBLOG_MCP_MAX_UPLOAD_BYTES;
  const prevMaxBytes = process.env.MAX_UPLOAD_BYTES;

  try {
    // 1. Constructor uploadRoot & maxUploadBytes enforcement.
    assert.throws(
      () => new VanBlogClient({ baseUrl: mock.baseUrl, token: 'tok', maxUploadBytes: 0 }),
      /maxUploadBytes must be a positive integer/,
    );
    assert.throws(
      () => new VanBlogClient({ baseUrl: mock.baseUrl, token: 'tok', maxUploadBytes: -10 }),
      /maxUploadBytes must be a positive integer/,
    );

    const client = new VanBlogClient({
      baseUrl: mock.baseUrl,
      token: 'tok',
      uploadRoot: allowedRoot,
      maxUploadBytes: 64,
    });

    // Allowed paths inside root (direct, nested, internal symlink, ..-prefixed filename, exact size boundary).
    await client.uploadImage({ filePath: validInRoot });
    await client.uploadImage({ filePath: validNested });
    await client.uploadImage({ filePath: validSymlinkInside });
    await client.uploadImage({ filePath: validDotDotName });
    await client.uploadImage({ filePath: exactLimitImg });
    assert.equal(uploadCalls, 5);

    const callsBeforeRejections = uploadCalls;

    // Out-of-root direct path, relative traversal, sibling prefix, nonexistent out-of-root path.
    await assert.rejects(
      () => client.uploadImage({ filePath: outsideImg }),
      /outside allowed VANBLOG_MCP_UPLOAD_ROOT/,
    );
    await assert.rejects(
      () => client.uploadImage({ filePath: path.join(allowedRoot, '..', 'outside', 'secret.png') }),
      /outside allowed VANBLOG_MCP_UPLOAD_ROOT/,
    );
    await assert.rejects(
      () => client.uploadImage({ filePath: siblingPrefixImg }),
      /outside allowed VANBLOG_MCP_UPLOAD_ROOT/,
    );
    await assert.rejects(
      () => client.uploadImage({ filePath: path.join(outsideDir, 'does-not-exist.png') }),
      /outside allowed VANBLOG_MCP_UPLOAD_ROOT/,
    );

    // Symlink escape (file symlink & directory symlink).
    await assert.rejects(
      () => client.uploadImage({ filePath: symlinkEscapeFile }),
      /outside allowed VANBLOG_MCP_UPLOAD_ROOT/,
    );
    await assert.rejects(
      () => client.uploadImage({ filePath: path.join(symlinkEscapeDir, 'secret.png') }),
      /outside allowed VANBLOG_MCP_UPLOAD_ROOT/,
    );

    // Symlink inside root pointing to non-image file and directory with image extension.
    await assert.rejects(
      () => client.uploadImage({ filePath: disguisedSymlinkInside }),
      /Unsupported image extension/,
    );
    await assert.rejects(
      () => client.uploadImage({ filePath: dirWithPngExt }),
      /regular file/,
    );

    // Exceeds MAX_UPLOAD_BYTES (65 > 64).
    await assert.rejects(
      () => client.uploadImage({ filePath: oversizedImg }),
      /exceeds MAX_UPLOAD_BYTES limit \(64 bytes\)/,
    );

    // Misconfigured uploadRoot (points to file instead of directory) fails closed.
    const badRootClient = new VanBlogClient({
      baseUrl: mock.baseUrl,
      token: 'tok',
      uploadRoot: validInRoot,
    });
    await assert.rejects(
      () => badRootClient.uploadImage({ filePath: validInRoot }),
      /is not a directory/,
    );

    assert.equal(uploadCalls, callsBeforeRejections);

    // 2. Environment variable configuration (multi-root VANBLOG_MCP_UPLOAD_ROOT & VANBLOG_MCP_MAX_UPLOAD_BYTES).
    process.env.VANBLOG_MCP_UPLOAD_ROOT = `${allowedRoot}${path.delimiter}${allowedRoot2}`;
    process.env.VANBLOG_MCP_MAX_UPLOAD_BYTES = '64';
    const envClient = new VanBlogClient({ baseUrl: mock.baseUrl, token: 'tok' });
    await envClient.uploadImage({ filePath: validInRoot2 });
    assert.equal(uploadCalls, callsBeforeRejections + 1);
    await assert.rejects(
      () => envClient.uploadImage({ filePath: outsideImg }),
      /outside allowed VANBLOG_MCP_UPLOAD_ROOT/,
    );
    await assert.rejects(
      () => envClient.uploadImage({ filePath: oversizedImg }),
      /exceeds MAX_UPLOAD_BYTES limit \(64 bytes\)/,
    );

    process.env.VANBLOG_MCP_MAX_UPLOAD_BYTES = 'not-a-number';
    await assert.rejects(
      () => envClient.uploadImage({ filePath: validInRoot }),
      /MAX_UPLOAD_BYTES must be a positive integer/,
    );
  } finally {
    if (prevUploadRoot === undefined) {
      delete process.env.VANBLOG_MCP_UPLOAD_ROOT;
    } else {
      process.env.VANBLOG_MCP_UPLOAD_ROOT = prevUploadRoot;
    }
    if (prevMcpMaxBytes === undefined) {
      delete process.env.VANBLOG_MCP_MAX_UPLOAD_BYTES;
    } else {
      process.env.VANBLOG_MCP_MAX_UPLOAD_BYTES = prevMcpMaxBytes;
    }
    if (prevMaxBytes === undefined) {
      delete process.env.MAX_UPLOAD_BYTES;
    } else {
      process.env.MAX_UPLOAD_BYTES = prevMaxBytes;
    }
    await mock.close();
    await fs.rm(baseTemp, { recursive: true, force: true });
  }
});

test('server tools/call enforces client-side token scope interception consistent with tools/list', async () => {
  let verifyCalls = 0;
  let grantedScopes = ['content:read'];
  const backendCalls = [];

  const mock = await startMockServer(async ({ req, res, url }) => {
    res.setHeader('Content-Type', 'application/json');
    if (req.method === 'GET' && url.pathname === '/api/admin/token/verify') {
      verifyCalls += 1;
      res.end(
        JSON.stringify({
          statusCode: 200,
          data: { valid: true, tokenType: 'api', scopes: grantedScopes },
        }),
      );
      return;
    }
    backendCalls.push(`${req.method} ${url.pathname}`);
    res.end(JSON.stringify({ statusCode: 200, data: { ok: true } }));
  });

  try {
    const client = new VanBlogClient({ baseUrl: mock.baseUrl, token: 'scoped-tok' });
    const handle = createJsonRpcHandler({ client });

    // Call tools/call directly BEFORE calling tools/list: must probe once and block out-of-scope tools.
    const blockedCreate = await handle({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'create_article', arguments: { title: 'Hi', category: 'Tech' } },
    });
    assert.equal(blockedCreate.result.isError, true);
    assert.match(blockedCreate.result.content[0].text, /requires "content:write"/);

    const blockedDeleteImg = await handle({
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: { name: 'delete_image', arguments: { sign: 'abc123' } },
    });
    assert.equal(blockedDeleteImg.result.isError, true);
    assert.match(blockedDeleteImg.result.content[0].text, /requires "admin:full"/);

    const blockedIsr = await handle({
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: { name: 'trigger_isr', arguments: {} },
    });
    assert.equal(blockedIsr.result.isError, true);
    assert.match(blockedIsr.result.content[0].text, /requires "admin:full"/);

    // Zero non-verify backend requests were sent for blocked tools.
    assert.deepEqual(backendCalls, []);
    assert.equal(verifyCalls, 1);

    // Permitted tools succeed and reuse the cached scope probe.
    const okList = await handle({
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: { name: 'list_articles', arguments: {} },
    });
    assert.notEqual(okList.result.isError, true);
    assert.deepEqual(backendCalls, ['GET /api/admin/article']);
    assert.equal(verifyCalls, 1);

    // tools/list reuses the same cached probe and matches isToolAllowedForScopes 1-to-1.
    const listRes = await handle({ jsonrpc: '2.0', id: 5, method: 'tools/list' });
    assert.equal(verifyCalls, 1);
    const listedSet = new Set(listRes.result.tools.map((t) => t.name));
    for (const tool of TOOL_DEFINITIONS) {
      assert.equal(
        listedSet.has(tool.name),
        isToolAllowedForScopes(tool.name, grantedScopes),
        `Scope parity mismatch for tool "${tool.name}"`,
      );
    }

    // verify_token is always allowed even without scope matching.
    const okVerify = await handle({
      jsonrpc: '2.0',
      id: 6,
      method: 'tools/call',
      params: { name: 'verify_token', arguments: {} },
    });
    assert.notEqual(okVerify.result.isError, true);

    // admin:full token permits admin-only tools such as delete_image and trigger_isr.
    grantedScopes = ['admin:full'];
    const adminHandle = createJsonRpcHandler({ client });
    const adminList = await adminHandle({ jsonrpc: '2.0', id: 7, method: 'tools/list' });
    assert.equal(adminList.result.tools.length, TOOL_DEFINITIONS.length);
    const okIsr = await adminHandle({
      jsonrpc: '2.0',
      id: 8,
      method: 'tools/call',
      params: { name: 'trigger_isr', arguments: {} },
    });
    assert.notEqual(okIsr.result.isError, true);
    assert.ok(backendCalls.includes('POST /api/admin/isr'));
  } finally {
    await mock.close();
  }
});

test('update_article.createdAt enforces ISO validation and manage_links/manage_nav_tools reject dangerous URL protocols', async () => {
  const recordedRequests = [];
  const mock = await startMockServer(async ({ req, res, url, rawBody }) => {
    res.setHeader('Content-Type', 'application/json');
    if (req.method === 'GET' && url.pathname === '/api/admin/token/verify') {
      res.end(JSON.stringify({ statusCode: 200, data: { valid: true, scopes: ['admin:full'] } }));
      return;
    }
    const body = rawBody.length ? JSON.parse(rawBody.toString('utf8')) : null;
    recordedRequests.push({ method: req.method, path: url.pathname, body });
    res.end(JSON.stringify({ statusCode: 200, data: { ok: true, ...(body || {}) } }));
  });

  try {
    const client = new VanBlogClient({ baseUrl: mock.baseUrl, token: 'sec-token' });
    const handle = createJsonRpcHandler({ client });
    const callRaw = (name, args) =>
      handle({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } });

    // Valid update_article.createdAt normalizes timezone offset and preserves year 0001 boundary.
    const validUpdate = await callRaw('update_article', {
      id: 42,
      createdAt: '2025-05-01T18:00:00+08:00',
    });
    assert.notEqual(validUpdate.result.isError, true);
    const validBoundaryUpdate = await callRaw('update_article', {
      id: 42,
      createdAt: '0001-01-01T00:00:00Z',
    });
    assert.notEqual(validBoundaryUpdate.result.isError, true);
    assert.equal(recordedRequests[0].body.createdAt, '2025-05-01T10:00:00.000Z');
    assert.equal(recordedRequests[1].body.createdAt, '0001-01-01T00:00:00.000Z');

    // Valid http(s) links and /static/ logos succeed.
    assert.notEqual(
      (
        await callRaw('manage_links', {
          action: 'upsert',
          name: 'Blog',
          url: 'https://example.com',
          logo: '/static/img/logo.png',
        })
      ).result.isError,
      true,
    );
    assert.notEqual(
      (
        await callRaw('manage_nav_tools', {
          action: 'create',
          name: 'Docs',
          url: 'http://docs.example.com',
          categoryId: 'cat-1',
          logo: 'https://cdn.example.com/icon.png',
        })
      ).result.isError,
      true,
    );
    assert.notEqual(
      (
        await callRaw('manage_nav_tools', {
          action: 'update',
          id: 'tool-1',
          url: 'https://docs.example.com/v2',
          logo: '',
        })
      ).result.isError,
      true,
    );

    const callsBeforeInvalid = recordedRequests.length;

    // Invalid update_article.createdAt values are rejected before hitting backend.
    for (const badDate of [
      'not-a-date',
      '2025-05-01',
      '2025-05-01T10:00:00',
      '2025-02-30T10:00:00.000Z',
      '2025-05-01T10:00:00+25:00',
    ]) {
      const res = await callRaw('update_article', { id: 42, createdAt: badDate });
      assert.equal(res.result.isError, true, `Expected update_article to reject createdAt="${badDate}"`);
    }

    // Dangerous protocols rejected on manage_links and manage_nav_tools (url & logo).
    const dangerousUrls = [
      'javascript:alert(1)',
      'JAVASCRIPT:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      'data:image/svg+xml,<svg onload=alert(1)>',
      'vbscript:msgbox(1)',
      'file:///etc/passwd',
      'ftp://example.com/file',
      '//evil.example.com',
      'https://example.com/\nheader-inject',
    ];

    for (const badUrl of dangerousUrls) {
      const linkRes = await callRaw('manage_links', {
        action: 'upsert',
        name: 'Bad',
        url: badUrl,
      });
      assert.equal(linkRes.result.isError, true, `manage_links must reject url="${badUrl}"`);

      const linkLogoRes = await callRaw('manage_links', {
        action: 'upsert',
        name: 'BadLogo',
        url: 'https://example.com',
        logo: badUrl,
      });
      assert.equal(linkLogoRes.result.isError, true, `manage_links must reject logo="${badUrl}"`);

      const navCreateRes = await callRaw('manage_nav_tools', {
        action: 'create',
        name: 'BadNav',
        url: badUrl,
        categoryId: 'cat-1',
      });
      assert.equal(navCreateRes.result.isError, true, `manage_nav_tools create must reject url="${badUrl}"`);

      const navUpdateRes = await callRaw('manage_nav_tools', {
        action: 'update',
        id: 'tool-1',
        url: badUrl,
      });
      assert.equal(navUpdateRes.result.isError, true, `manage_nav_tools update must reject url="${badUrl}"`);

      const navLogoRes = await callRaw('manage_nav_tools', {
        action: 'update',
        id: 'tool-1',
        logo: badUrl,
      });
      assert.equal(navLogoRes.result.isError, true, `manage_nav_tools update must reject logo="${badUrl}"`);
    }

    assert.equal(recordedRequests.length, callsBeforeInvalid);
  } finally {
    await mock.close();
  }
});

test('modular tools domains aggregate cleanly and expose delete_image, scan_article_images, get_site_info, trigger_isr, get_isr_setting, and get_search_index_status', async () => {
  // Verify domain submodule split and backward-compatible aggregation.
  assert.ok(ARTICLE_TOOLS.length > 0);
  assert.ok(DRAFTS_DOCS_TOOLS.length > 0);
  assert.ok(SITE_META_TOOLS.length > 0);
  assert.ok(COMMENTS_OPS_TOOLS.length > 0);
  assert.equal(
    ARTICLE_TOOLS.length + DRAFTS_DOCS_TOOLS.length + SITE_META_TOOLS.length + COMMENTS_OPS_TOOLS.length,
    TOOL_DEFINITIONS.length,
  );
  assert.equal(new Set(TOOL_DEFINITIONS.map((t) => t.name)).size, TOOL_DEFINITIONS.length);

  const recordedRequests = [];
  const mock = await startMockServer(async ({ req, res, url }) => {
    res.setHeader('Content-Type', 'application/json');
    if (req.method === 'GET' && url.pathname === '/api/admin/token/verify') {
      res.end(JSON.stringify({ statusCode: 200, data: { valid: true, scopes: ['admin:full'] } }));
      return;
    }
    recordedRequests.push({ method: req.method, path: url.pathname });

    if (req.method === 'DELETE' && url.pathname === '/api/admin/img/abc123') {
      res.end(JSON.stringify({ statusCode: 200, data: { deletedCount: 1 } }));
      return;
    }
    if (req.method === 'POST' && url.pathname === '/api/admin/img/scan') {
      res.end(JSON.stringify({ statusCode: 200, data: { total: 5, errorLinks: [] } }));
      return;
    }
    if (req.method === 'GET' && url.pathname === '/api/admin/meta/site') {
      res.end(JSON.stringify({ statusCode: 200, data: { siteName: 'VanBlog', author: 'Admin' } }));
      return;
    }
    if (req.method === 'POST' && url.pathname === '/api/admin/isr') {
      res.end(JSON.stringify({ statusCode: 200, data: 'triggered' }));
      return;
    }
    if (req.method === 'GET' && url.pathname === '/api/admin/isr') {
      res.end(JSON.stringify({ statusCode: 200, data: { mode: 'onDemand', delay: 0 } }));
      return;
    }
    if (req.method === 'GET' && url.pathname === '/api/admin/search/status') {
      res.end(JSON.stringify({ statusCode: 200, data: { pgvectorAvailable: true, totalChunks: 120 } }));
      return;
    }

    res.statusCode = 404;
    res.end(JSON.stringify({ statusCode: 404, message: `Unhandled ${req.method} ${url.pathname}` }));
  });

  try {
    const client = new VanBlogClient({ baseUrl: mock.baseUrl, token: 'admin-token' });
    const handle = createJsonRpcHandler({ client });
    const callRaw = (name, args = {}) =>
      handle({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } });
    const call = async (name, args = {}) => {
      const res = await callRaw(name, args);
      assert.notEqual(res.result.isError, true, `${name} failed: ${res.result.content[0].text}`);
      return JSON.parse(res.result.content[0].text);
    };

    assert.deepEqual(await call('delete_image', { sign: 'abc123' }), { deletedCount: 1 });
    assert.deepEqual(await call('scan_article_images'), { total: 5, errorLinks: [] });
    assert.deepEqual(await call('get_site_info'), { siteName: 'VanBlog', author: 'Admin' });
    assert.equal(await call('trigger_isr'), 'triggered');
    assert.deepEqual(await call('get_isr_setting'), { mode: 'onDemand', delay: 0 });
    assert.deepEqual(await call('get_search_index_status'), {
      pgvectorAvailable: true,
      totalChunks: 120,
    });

    const countBeforeRejections = recordedRequests.length;
    // delete_image blocks path traversal so /api/admin/img/all/delete can never be invoked.
    for (const badSign of ['all/delete', '..', '../etc', '   ']) {
      const res = await callRaw('delete_image', { sign: badSign });
      assert.equal(res.result.isError, true, `delete_image must reject sign="${badSign}"`);
    }
    const extraIsrArg = await callRaw('trigger_isr', { force: true });
    assert.equal(extraIsrArg.result.isError, true);
    assert.match(extraIsrArg.result.content[0].text, /Unknown property "force"/);

    assert.equal(recordedRequests.length, countBeforeRejections);
  } finally {
    await mock.close();
  }
});

test('MCP fails closed on tools/call when verifyToken fails, refreshes expired scope cache, and enforces field validators', async () => {
  let verifyCalls = 0;
  let verifyShouldFail = true;
  let scopes = ['content:read'];
  const calls = [];
  const client = {
    verifyToken: async () => {
      verifyCalls += 1;
      if (verifyShouldFail) {
        throw new Error('network error');
      }
      return { valid: true, scopes };
    },
    listArticles: async () => {
      calls.push('listArticles');
      return { articles: [] };
    },
    updateMenus: async () => {
      calls.push('updateMenus');
      return { ok: true };
    },
    createNavTool: async () => {
      calls.push('createNavTool');
      return { ok: true };
    },
    createSeries: async () => {
      calls.push('createSeries');
      return { ok: true };
    },
    scheduleDraft: async () => {
      calls.push('scheduleDraft');
      return { ok: true };
    },
    updateArticle: async () => {
      calls.push('updateArticle');
      return { ok: true };
    },
  };

  const handle = createJsonRpcHandler({ client, scopeCacheTtlMs: 20 });
  const callRaw = (name, args = {}) =>
    handle({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } });

  // tools/call fails closed when verifyToken rejects.
  const failClosedRes = await callRaw('list_articles', {});
  assert.equal(failClosedRes.result.isError, true);
  assert.match(failClosedRes.result.content[0].text, /Unable to verify API token scopes/);
  assert.deepEqual(calls, []);

  // Once verifyToken recovers, scope cache expires after TTL and picks up narrowed scopes.
  verifyShouldFail = false;
  assert.notEqual((await callRaw('list_articles', {})).result.isError, true);
  scopes = ['comment:moderate'];
  await new Promise((resolve) => setTimeout(resolve, 30));
  const deniedAfterRefresh = await callRaw('list_articles', {});
  assert.equal(deniedAfterRefresh.result.isError, true);
  assert.ok(verifyCalls >= 3);

  // Field validators reject dangerous/malformed inputs before reaching client methods.
  const unfiltered = createJsonRpcHandler({ client, filterByTokenScopes: false });
  const callUnfiltered = (name, args = {}) =>
    unfiltered({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } });

  for (const [tool, args] of [
    ['manage_menus', { action: 'update', data: [{ id: 1, name: 'Bad', value: 'javascript:alert(1)', level: 0 }] }],
    ['manage_menus', { action: 'update', data: [{ id: 1, name: 'Bad', value: '//evil.com', level: 0 }] }],
    ['manage_nav_tools', { action: 'create', name: 'Tool', url: 'https://example.com', categoryId: 'c1', customIcon: 'javascript:alert(1)' }],
    ['manage_nav_tools', { action: 'create', name: 'Tool', url: 'https://example.com', categoryId: 'c1', logo: '/static/%2e%2e/secret.png' }],
    ['manage_nav_tools', { action: 'create', name: 'Tool', url: 'https://example.com', categoryId: 'c1', logo: '/static/%252e%252e/secret.png' }],
    ['manage_nav_tools', { action: 'create', name: 'Tool', url: 'https://example.com', categoryId: 'c1', logo: '/static/%255csecret.png' }],
    ['manage_nav_tools', { action: 'create', name: 'Tool', url: 'https://example.com', categoryId: 'c1', logo: '/static/%2500.png' }],
    ['manage_menus', { action: 'update', data: [{ id: 1, name: 'Bad', value: '/', level: 0, children: [{ id: 2, name: 'Sub', value: '/', level: 1, children: [{ id: 3, name: 'Deep', value: 'javascript:alert(1)', level: 2 }] }] }] }],
    ['create_series', { slug: 'Bad Slug!', title: 'Title' }],
    ['schedule_draft', { id: 1, scheduledAt: 'not-a-date' }],
    ['update_article', { id: 1, title: '   ' }],
  ]) {
    const res = await callUnfiltered(tool, args);
    assert.equal(res.result.isError, true, `${tool} should reject invalid args`);
  }

  // Anchor menu hrefs are permitted.
  const anchorMenuRes = await callUnfiltered('manage_menus', {
    action: 'update',
    data: [{ id: 1, name: 'Top', value: '#top', level: 0 }],
  });
  assert.notEqual(anchorMenuRes.result.isError, true);

  // Generic MAX_UPLOAD_BYTES env var is ignored by VanBlogClient.
  const prevGeneric = process.env.MAX_UPLOAD_BYTES;
  const prevScoped = process.env.VANBLOG_MCP_MAX_UPLOAD_BYTES;
  try {
    delete process.env.VANBLOG_MCP_MAX_UPLOAD_BYTES;
    process.env.MAX_UPLOAD_BYTES = '1';
    const envClient = new VanBlogClient({ baseUrl: 'http://127.0.0.1:1', token: 't' });
    assert.equal(envClient.getMaxUploadBytes(), MAX_UPLOAD_BYTES);
  } finally {
    if (prevGeneric === undefined) delete process.env.MAX_UPLOAD_BYTES;
    else process.env.MAX_UPLOAD_BYTES = prevGeneric;
    if (prevScoped === undefined) delete process.env.VANBLOG_MCP_MAX_UPLOAD_BYTES;
    else process.env.VANBLOG_MCP_MAX_UPLOAD_BYTES = prevScoped;
  }
});
