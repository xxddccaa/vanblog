export const PIPELINE_SANDBOX_PRELOAD = `
  'use strict';
  const Module = require('node:module');
  const blocked = new Set([
    '_http_agent', '_http_client', '_http_common', '_http_incoming', '_http_outgoing',
    '_http_server', '_stream_wrap', '_tls_common', '_tls_wrap',
    'child_process', 'cluster', 'dgram', 'dns', 'dns/promises', 'http', 'http2', 'https',
    'inspector', 'inspector/promises', 'module', 'net', 'repl', 'tls', 'vm', 'worker_threads'
  ]);
  const blockedBindings = new Set([
    'cares_wrap', 'http_parser', 'inspector', 'pipe_wrap', 'process_wrap', 'spawn_sync',
    'stream_wrap', 'tcp_wrap', 'udp_wrap'
  ]);
  const normalize = (request) =>
    String(request || '').replace(/^node:/i, '').split(/[?#]/, 1)[0];
  const isBlocked = (request) => blocked.has(normalize(request));
  const originalLoad = Module._load;
  Module._load = function(request, parent, isMain) {
    if (isBlocked(request)) {
      throw new Error('流水线沙箱禁止加载模块: ' + request);
    }
    return originalLoad.call(this, request, parent, isMain);
  };
  if (typeof process.getBuiltinModule === 'function') {
    const originalGetBuiltinModule = process.getBuiltinModule.bind(process);
    process.getBuiltinModule = (request) => {
      if (isBlocked(request)) {
        throw new Error('流水线沙箱禁止加载模块: ' + request);
      }
      return originalGetBuiltinModule(request);
    };
  }
  // Intercept ESM dynamic import() synchronously because registerHooks avoids spawning a worker thread under --permission.
  if (typeof Module.registerHooks !== 'function') {
    throw new Error('Pipeline sandbox requires Module.registerHooks support');
  }
  Module.registerHooks({
    resolve(specifier, context, nextResolve) {
      if (isBlocked(specifier)) {
        throw new Error('Pipeline sandbox blocks module: ' + specifier);
      }
      const resolved = nextResolve(specifier, context);
      if (
        resolved &&
        typeof resolved.url === 'string' &&
        /^node:/i.test(resolved.url) &&
        isBlocked(resolved.url)
      ) {
        throw new Error('Pipeline sandbox blocks module: ' + resolved.url);
      }
      return resolved;
    },
    load(url, context, nextLoad) {
      if (typeof url === 'string' && /^node:/i.test(url) && isBlocked(url)) {
        throw new Error('Pipeline sandbox blocks module: ' + url);
      }
      return nextLoad(url, context);
    },
  });
  if (typeof process.binding === 'function') {
    const originalBinding = process.binding.bind(process);
    process.binding = (request) => {
      if (blockedBindings.has(normalize(request))) {
        throw new Error('流水线沙箱禁止访问原生绑定: ' + request);
      }
      return originalBinding(request);
    };
  }
  globalThis.fetch = undefined;
  globalThis.WebSocket = undefined;
  globalThis.EventSource = undefined;
`;
