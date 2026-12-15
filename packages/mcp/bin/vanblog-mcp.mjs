#!/usr/bin/env node
import { VanBlogClient } from '../src/client.mjs';
import { startMcpStdioServer } from '../src/server.mjs';

const parseCliArgs = (argv) => {
  const result = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--url' && argv[i + 1]) {
      result.url = argv[++i];
    } else if (arg.startsWith('--url=')) {
      result.url = arg.slice('--url='.length);
    } else if (arg === '--token' && argv[i + 1]) {
      result.token = argv[++i];
    } else if (arg.startsWith('--token=')) {
      result.token = arg.slice('--token='.length);
    } else if (arg === '--all-tools') {
      result.allTools = true;
    }
  }
  return result;
};

const cli = parseCliArgs(process.argv.slice(2));
const baseUrl = cli.url || process.env.VANBLOG_URL || process.env.VANBLOG_BASE_URL || '';
const token = cli.token || process.env.VANBLOG_TOKEN || '';
const allTools =
  Boolean(cli.allTools) ||
  process.env.VANBLOG_MCP_ALL_TOOLS === '1' ||
  process.env.VANBLOG_MCP_ALL_TOOLS === 'true';

if (!baseUrl || !token) {
  process.stderr.write(
    'Usage: VANBLOG_URL=https://blog.example.com VANBLOG_TOKEN=<api-token> vanblog-mcp [--url URL] [--token TOKEN] [--all-tools]\n',
  );
  process.exit(1);
}

try {
  const client = new VanBlogClient({ baseUrl, token });
  startMcpStdioServer({ client, filterByTokenScopes: !allTools });
} catch (error) {
  process.stderr.write(
    `[vanblog-mcp] Startup failed: ${error instanceof Error ? error.message : String(error)}\n`,
  );
  process.exit(1);
}
