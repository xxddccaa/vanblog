import readline from 'node:readline';
import { TOOL_DEFINITIONS, executeTool } from './tools.mjs';

const DEFAULT_PROTOCOL_VERSION = '2024-11-05';

const writeJsonRpc = (output, payload) => {
  output.write(`${JSON.stringify(payload)}\n`);
};

export function createJsonRpcHandler({
  client,
  serverInfo = { name: 'vanblog-mcp', version: '1.0.0' },
} = {}) {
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
      const protocolVersion =
        typeof params?.protocolVersion === 'string' && params.protocolVersion
          ? params.protocolVersion
          : DEFAULT_PROTOCOL_VERSION;
      return {
        jsonrpc: '2.0',
        id: id ?? null,
        result: {
          protocolVersion,
          capabilities: {
            tools: {},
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

    if (method === 'tools/list') {
      return {
        jsonrpc: '2.0',
        id: id ?? null,
        result: {
          tools: TOOL_DEFINITIONS,
        },
      };
    }

    if (method === 'tools/call') {
      const toolName = params?.name;
      const toolArgs = params?.arguments && typeof params.arguments === 'object' ? params.arguments : {};
      if (typeof toolName !== 'string' || !toolName) {
        return {
          jsonrpc: '2.0',
          id: id ?? null,
          error: { code: -32602, message: 'Invalid params: tool name is required' },
        };
      }
      try {
        const result = await executeTool(client, toolName, toolArgs);
        return {
          jsonrpc: '2.0',
          id: id ?? null,
          result: {
            content: [
              {
                type: 'text',
                text: JSON.stringify(result, null, 2),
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
} = {}) {
  const handleMessage = createJsonRpcHandler({ client });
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
