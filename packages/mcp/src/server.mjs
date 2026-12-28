import readline from 'node:readline';
import { listDocResources, readDocResource } from './resources.mjs';
import {
  TOOL_DEFINITIONS,
  TOOL_REQUIRED_SCOPES,
  executeTool,
  filterToolsByScopes,
  hasTool,
  isToolAllowedForScopes,
} from './tools.mjs';

const DEFAULT_PROTOCOL_VERSION = '2024-11-05';
const SUPPORTED_PROTOCOL_VERSIONS = new Set(['2025-03-26', '2024-11-05']);
const DEFAULT_SCOPE_PROBE_TIMEOUT_MS = 5000;
const DEFAULT_SCOPE_CACHE_TTL_MS = 60_000;

const negotiateProtocolVersion = (requested) => {
  if (typeof requested !== 'string' || !requested.trim()) {
    return DEFAULT_PROTOCOL_VERSION;
  }
  return SUPPORTED_PROTOCOL_VERSIONS.has(requested) ? requested : '2025-03-26';
};

const writeJsonRpc = (output, payload) => {
  output.write(`${JSON.stringify(payload)}\n`);
};

export function createJsonRpcHandler({
  client,
  serverInfo = { name: 'vanblog-mcp', version: '1.0.0' },
  filterByTokenScopes = true,
  scopeProbeTimeoutMs = DEFAULT_SCOPE_PROBE_TIMEOUT_MS,
  scopeCacheTtlMs = DEFAULT_SCOPE_CACHE_TTL_MS,
} = {}) {
  let resolvedScopes = null;
  let resolvedScopesExpiresAt = 0;
  let pendingScopeProbe = null;

  const resolveTokenScopes = async () => {
    if (!filterByTokenScopes || !client || typeof client.verifyToken !== 'function') {
      return null;
    }
    if (resolvedScopes !== null && Date.now() < resolvedScopesExpiresAt) {
      return resolvedScopes;
    }
    if (!pendingScopeProbe) {
      pendingScopeProbe = (async () => {
        try {
          const info = await client.verifyToken({ timeoutMs: scopeProbeTimeoutMs });
          if (Array.isArray(info?.scopes)) {
            const validScopes = info.scopes.filter(
              (scope) => typeof scope === 'string' && scope.trim().length > 0,
            );
            if (validScopes.length > 0) {
              resolvedScopes = validScopes;
              resolvedScopesExpiresAt = Date.now() + scopeCacheTtlMs;
              return resolvedScopes;
            }
          }
          resolvedScopes = null;
          resolvedScopesExpiresAt = 0;
          return null;
        } catch {
          resolvedScopes = null;
          resolvedScopesExpiresAt = 0;
          return null;
        } finally {
          pendingScopeProbe = null;
        }
      })();
    }
    return pendingScopeProbe;
  };

  const resolveToolsForList = async () => {
    const scopes = await resolveTokenScopes();
    return scopes ? filterToolsByScopes(scopes) : TOOL_DEFINITIONS;
  };

  return async (message) => {
    if (!message || typeof message !== 'object' || Array.isArray(message)) {
      return {
        jsonrpc: '2.0',
        id: null,
        error: { code: -32600, message: 'Invalid Request' },
      };
    }

    const { id, method, params } = message;
    const isNotification = id === undefined;

    if (typeof method !== 'string') {
      if (isNotification) return null;
      return {
        jsonrpc: '2.0',
        id,
        error: { code: -32600, message: 'Invalid Request: missing method' },
      };
    }

    if (method === 'notifications/initialized' || method.startsWith('notifications/')) {
      return null;
    }

    if (method === 'initialize') {
      const protocolVersion = negotiateProtocolVersion(params?.protocolVersion);
      return {
        jsonrpc: '2.0',
        id: id ?? null,
        result: {
          protocolVersion,
          capabilities: {
            tools: {},
            resources: {},
          },
          serverInfo,
        },
      };
    }

    if (method === 'ping') {
      return {
        jsonrpc: '2.0',
        id: id ?? null,
        result: {},
      };
    }

    if (method === 'resources/list') {
      const resources = await listDocResources();
      return {
        jsonrpc: '2.0',
        id: id ?? null,
        result: {
          resources,
        },
      };
    }

    if (method === 'resources/read') {
      const uri = params?.uri;
      if (typeof uri !== 'string' || !uri) {
        return {
          jsonrpc: '2.0',
          id: id ?? null,
          error: { code: -32602, message: 'Invalid params: resource uri is required' },
        };
      }
      try {
        const result = await readDocResource(uri);
        return {
          jsonrpc: '2.0',
          id: id ?? null,
          result,
        };
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        return {
          jsonrpc: '2.0',
          id: id ?? null,
          error: { code: -32002, message: msg },
        };
      }
    }

    if (method === 'tools/list') {
      const tools = await resolveToolsForList();
      return {
        jsonrpc: '2.0',
        id: id ?? null,
        result: {
          tools,
        },
      };
    }

    if (method === 'tools/call') {
      const toolName = params?.name;
      const rawArgs = params?.arguments;
      if (typeof toolName !== 'string' || !toolName) {
        return {
          jsonrpc: '2.0',
          id: id ?? null,
          error: { code: -32602, message: 'Invalid params: tool name is required' },
        };
      }
      if (
        rawArgs !== undefined &&
        (rawArgs === null || typeof rawArgs !== 'object' || Array.isArray(rawArgs))
      ) {
        return {
          jsonrpc: '2.0',
          id: id ?? null,
          error: { code: -32602, message: 'Invalid params: tool arguments must be a JSON object' },
        };
      }
      const toolArgs = rawArgs ?? {};
      // Mirror tools/list scope filtering on tools/call and fail closed when scope probing fails.
      if (
        filterByTokenScopes &&
        client &&
        typeof client.verifyToken === 'function' &&
        hasTool(toolName)
      ) {
        const requiredScope = TOOL_REQUIRED_SCOPES[toolName];
        if (requiredScope !== null) {
          const scopes = await resolveTokenScopes();
          if (!scopes) {
            return {
              jsonrpc: '2.0',
              id: id ?? null,
              result: {
                isError: true,
                content: [
                  {
                    type: 'text',
                    text: `Unable to verify API token scopes for tool "${toolName}"; retry after backend connectivity recovers`,
                  },
                ],
              },
            };
          }
          if (!isToolAllowedForScopes(toolName, scopes)) {
            return {
              jsonrpc: '2.0',
              id: id ?? null,
              result: {
                isError: true,
                content: [
                  {
                    type: 'text',
                    text: `Tool "${toolName}" is not permitted for the current API token scope (requires "${requiredScope}", granted: ${scopes.join(', ')})`,
                  },
                ],
              },
            };
          }
        }
      }
      try {
        const result = await executeTool(client, toolName, toolArgs);
        const text = JSON.stringify(result === undefined ? null : result, null, 2) ?? 'null';
        return {
          jsonrpc: '2.0',
          id: id ?? null,
          result: {
            content: [
              {
                type: 'text',
                text,
              },
            ],
          },
        };
      } catch (error) {
        const errorText = error instanceof Error ? error.message : String(error);
        return {
          jsonrpc: '2.0',
          id: id ?? null,
          result: {
            isError: true,
            content: [
              {
                type: 'text',
                text: errorText,
              },
            ],
          },
        };
      }
    }

    if (isNotification) {
      return null;
    }

    return {
      jsonrpc: '2.0',
      id,
      error: { code: -32601, message: `Method not found: ${method}` },
    };
  };
}

export function startMcpStdioServer({
  client,
  input = process.stdin,
  output = process.stdout,
  errorOutput = process.stderr,
  filterByTokenScopes = true,
  scopeProbeTimeoutMs = DEFAULT_SCOPE_PROBE_TIMEOUT_MS,
} = {}) {
  const handleMessage = createJsonRpcHandler({
    client,
    filterByTokenScopes,
    scopeProbeTimeoutMs,
  });
  const rl = readline.createInterface({
    input,
    crlfDelay: Infinity,
  });

  // Serialize line processing to preserve JSON-RPC response ordering.
  let queue = Promise.resolve();

  rl.on('line', (line) => {
    const trimmed = line.trim();
    if (!trimmed) {
      return;
    }
    queue = queue.then(async () => {
      let parsed;
      try {
        parsed = JSON.parse(trimmed);
      } catch {
        writeJsonRpc(output, {
          jsonrpc: '2.0',
          id: null,
          error: { code: -32700, message: 'Parse error' },
        });
        return;
      }
      try {
        const response = await handleMessage(parsed);
        if (response !== null) {
          writeJsonRpc(output, response);
        }
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        errorOutput.write(`[vanblog-mcp] Unexpected handler error: ${msg}\n`);
      }
    });
  });

  return {
    close: () => rl.close(),
    waitForIdle: () => queue,
  };
}
