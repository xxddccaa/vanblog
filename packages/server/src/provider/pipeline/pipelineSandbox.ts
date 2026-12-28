export const PIPELINE_SANDBOX_PRELOAD = `
  'use strict';
  const Module = require('node:module');
  // Capture primordials before user code runs so prototype mutation cannot bypass sandbox checks.
  const _String = String;
  const _Error = Error;
  const _ReflectApply = Reflect.apply;
  const _setHas = Set.prototype.has;
  const _strReplace = String.prototype.replace;
  const _strSplit = String.prototype.split;
  const _strSlice = String.prototype.slice;
  const _strToLowerCase = String.prototype.toLowerCase;
  const _strIndexOf = String.prototype.indexOf;
  const _regExpTest = RegExp.prototype.test;
  const _objectFreeze = Object.freeze;
  const _nodePrefixRe = /^node:/i;
  const _queryHashRe = /[?#]/;
  const blocked = _objectFreeze(new Set([
    '_http_agent', '_http_client', '_http_common', '_http_incoming', '_http_outgoing',
    '_http_server', '_stream_wrap', '_tls_common', '_tls_wrap',
    'child_process', 'cluster', 'dgram', 'dns', 'dns/promises', 'http', 'http2', 'https',
    'inspector', 'inspector/promises', 'module', 'net', 'repl', 'tls', 'vm', 'worker_threads'
  ]));
  const blockedBindings = _objectFreeze(new Set([
    'cares_wrap', 'http_parser', 'inspector', 'pipe_wrap', 'process_wrap', 'spawn_sync',
    'stream_wrap', 'tcp_wrap', 'udp_wrap'
  ]));
  const hasNodePrefix = (value) => {
    if (typeof value !== 'string') return false;
    const head = _ReflectApply(_strToLowerCase, _ReflectApply(_strSlice, value, [0, 5]), []);
    return head === 'node:';
  };
  const normalize = (request) => {
    let raw = _String(request == null ? '' : request);
    if (hasNodePrefix(raw)) {
      raw = _ReflectApply(_strSlice, raw, [5]);
    }
    const qIdx = _ReflectApply(_strIndexOf, raw, ['?']);
    const hIdx = _ReflectApply(_strIndexOf, raw, ['#']);
    let end = -1;
    if (qIdx >= 0 && hIdx >= 0) {
      end = qIdx < hIdx ? qIdx : hIdx;
    } else if (qIdx >= 0) {
      end = qIdx;
    } else if (hIdx >= 0) {
      end = hIdx;
    }
    return end >= 0 ? _ReflectApply(_strSlice, raw, [0, end]) : raw;
  };
  // Keep references to the captured regex helpers so linters/audits see all primitives captured upfront.
  void _strReplace;
  void _strSplit;
  void _regExpTest;
  void _nodePrefixRe;
  void _queryHashRe;
  const isBlocked = (request) => _ReflectApply(_setHas, blocked, [normalize(request)]);
  const isBlockedBinding = (request) => _ReflectApply(_setHas, blockedBindings, [normalize(request)]);
  const coerceRequest = (request) => (typeof request === 'string' ? request : _String(request == null ? '' : request));
  const originalLoad = Module._load;
  Module._load = function(request, parent, isMain) {
    const specifier = coerceRequest(request);
    if (isBlocked(specifier)) {
      throw new _Error('Pipeline sandbox blocks module: ' + specifier);
    }
    return _ReflectApply(originalLoad, this, [specifier, parent, isMain]);
  };
  if (typeof process.getBuiltinModule === 'function') {
    const originalGetBuiltinModule = process.getBuiltinModule;
    process.getBuiltinModule = (request) => {
      const specifier = coerceRequest(request);
      if (isBlocked(specifier)) {
        throw new _Error('Pipeline sandbox blocks module: ' + specifier);
      }
      return _ReflectApply(originalGetBuiltinModule, process, [specifier]);
    };
  }
  // Intercept ESM dynamic import() synchronously because registerHooks avoids spawning a worker thread under --permission.
  if (typeof Module.registerHooks !== 'function') {
    throw new _Error('Pipeline sandbox requires Module.registerHooks support');
  }
  Module.registerHooks({
    resolve(specifier, context, nextResolve) {
      const safeSpecifier = coerceRequest(specifier);
      if (isBlocked(safeSpecifier)) {
        throw new _Error('Pipeline sandbox blocks module: ' + safeSpecifier);
      }
      const resolved = nextResolve(safeSpecifier, context);
      if (
        resolved &&
        typeof resolved.url === 'string' &&
        hasNodePrefix(resolved.url) &&
        isBlocked(resolved.url)
      ) {
        throw new _Error('Pipeline sandbox blocks module: ' + resolved.url);
      }
      return resolved;
    },
    load(url, context, nextLoad) {
      if (typeof url === 'string' && hasNodePrefix(url) && isBlocked(url)) {
        throw new _Error('Pipeline sandbox blocks module: ' + url);
      }
      return nextLoad(url, context);
    },
  });
  if (typeof process.binding === 'function') {
    const originalBinding = process.binding;
    process.binding = (request) => {
      const bindingName = coerceRequest(request);
      if (isBlockedBinding(bindingName)) {
        throw new _Error('Pipeline sandbox blocks native binding: ' + bindingName);
      }
      return _ReflectApply(originalBinding, process, [bindingName]);
    };
  }
  if (typeof process._linkedBinding === 'function') {
    const originalLinkedBinding = process._linkedBinding;
    process._linkedBinding = (request) => {
      const bindingName = coerceRequest(request);
      if (isBlockedBinding(bindingName)) {
        throw new _Error('Pipeline sandbox blocks native binding: ' + bindingName);
      }
      return _ReflectApply(originalLinkedBinding, process, [bindingName]);
    };
  }
  if (typeof process.dlopen === 'function') {
    process.dlopen = () => {
      throw new _Error('Pipeline sandbox blocks native addon loading via process.dlopen');
    };
  }
  globalThis.fetch = undefined;
  globalThis.WebSocket = undefined;
  globalThis.EventSource = undefined;
`;
