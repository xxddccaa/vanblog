import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import test from 'node:test';

import { VanBlogClient } from '../src/client.mjs';
import { createJsonRpcHandler, startMcpStdioServer } from '../src/server.mjs';
import { TOOL_DEFINITIONS } from '../src/tools.mjs';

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
  assert.ok(names.includes('upload_image'));
  assert.ok(names.includes('moderate_comment'));

  for (const forbidden of [
    'backup',
    'clear_all',
    'create_token',
    'update_setting',
    'restore_password',
    'run_pipeline',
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
          data: { valid: true, name: 'mcp', tokenType: 'api', scopes: ['content:read'] },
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
      params: { name: 'moderate_comment', arguments: { id: 5, action: 'purge' } },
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
      scopes: ['content:read'],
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

test('upload_image sends multipart/form-data file field and rejects non-image extensions', async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'vanblog-mcp-test-'));
  const imgPath = path.join(tempDir, 'sample.png');
  const txtPath = path.join(tempDir, 'notes.txt');
  await fs.writeFile(imgPath, Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  await fs.writeFile(txtPath, 'not an image');

  const mock = await startMockServer(async ({ req, res, url, rawBody }) => {
    assert.equal(req.method, 'POST');
    assert.equal(url.pathname, '/api/admin/img/upload');
    assert.equal(req.headers.token, 'media-token');
    assert.match(String(req.headers['content-type']), /multipart\/form-data/);
    const bodyStr = rawBody.toString('utf8');
    assert.match(bodyStr, /name="file"; filename="sample\.png"/);
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ statusCode: 200, data: { src: '/static/img/sample.webp', isNew: true } }));
  });

  try {
    const client = new VanBlogClient({ baseUrl: mock.baseUrl, token: 'media-token' });
    const uploaded = await client.uploadImage({ filePath: imgPath });
    assert.deepEqual(uploaded, { src: '/static/img/sample.webp', isNew: true });

    await assert.rejects(() => client.uploadImage({ filePath: txtPath }), /Unsupported image extension/);
  } finally {
    await mock.close();
    await fs.rm(tempDir, { recursive: true, force: true });
  }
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
