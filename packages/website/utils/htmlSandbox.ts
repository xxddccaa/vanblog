export const HTML_SANDBOX_HOST_PATH = '/sandbox/html-host';
export const HTML_SANDBOX_RUNNER_PATH = '/sandbox/html-runner';
export const HTML_SANDBOX_MIN_HEIGHT = 180;
export const HTML_SANDBOX_MAX_HEIGHT = 2400;

export type SandboxThemeMode = 'light' | 'dark';

export function sanitizeSandboxNonce(raw: unknown): string {
  if (typeof raw === 'string' && /^[A-Za-z0-9+/=_-]{16,128}$/.test(raw)) {
    return raw;
  }
  return btoa(crypto.randomUUID());
}

export const buildHtmlSandboxHostContentSecurityPolicy = (nonce: string) =>
  [
    "default-src 'none'",
    `script-src 'nonce-${sanitizeSandboxNonce(nonce)}'`,
    "style-src 'unsafe-inline'",
    "frame-src 'self'",
    "connect-src 'none'",
    "form-action 'none'",
    "object-src 'none'",
    "base-uri 'none'",
    "frame-ancestors 'self'",
  ].join('; ');

export const buildHtmlSandboxContentSecurityPolicy = () =>
  [
    "default-src 'none'",
    "script-src 'unsafe-inline'",
    "style-src 'unsafe-inline'",
    'img-src data: blob:',
    'font-src data:',
    'media-src data: blob:',
    "connect-src 'none'",
    "form-action 'none'",
    "frame-src 'none'",
    "object-src 'none'",
    "base-uri 'none'",
    "frame-ancestors 'self'",
  ].join('; ');

export function normalizeSandboxTheme(theme: unknown): SandboxThemeMode {
  return theme === 'dark' ? 'dark' : 'light';
}

export function clampSandboxHeight(height: number): number {
  if (!Number.isFinite(height)) {
    return HTML_SANDBOX_MIN_HEIGHT;
  }
  return Math.min(HTML_SANDBOX_MAX_HEIGHT, Math.max(HTML_SANDBOX_MIN_HEIGHT, Math.ceil(height)));
}

function escapeInlineJson(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/\u2028|\u2029/g, (ch) => (ch === '\u2028' ? '\\u2028' : '\\u2029'));
}

// Single shared client prelude runtime shared by injectSandboxPrelude and the
// /sandbox/html-runner bootstrapper so both paths stay byte-for-byte identical.
const SANDBOX_PRELUDE_BODY = [
  `var MIN_H=${HTML_SANDBOX_MIN_HEIGHT};`,
  `var MAX_H=${HTML_SANDBOX_MAX_HEIGHT};`,
  'var root=document.documentElement;',
  'function applyTheme(next){',
  'var mode=next==="dark"?"dark":"light";',
  'if(root){root.dataset.theme=mode;root.style.colorScheme=mode;}',
  '}',
  'applyTheme(INITIAL_THEME);',
  'function createMemoryStorage(){',
  'var store=Object.create(null);',
  'return{',
  'get length(){return Object.keys(store).length;},',
  'clear:function(){store=Object.create(null);},',
  'getItem:function(k){var key=String(k);return Object.prototype.hasOwnProperty.call(store,key)?store[key]:null;},',
  'key:function(i){var keys=Object.keys(store);return i>=0&&i<keys.length?keys[i]:null;},',
  'removeItem:function(k){delete store[String(k)];},',
  'setItem:function(k,v){store[String(k)]=String(v);}',
  '};',
  '}',
  'function ensureSafeStorage(name){',
  'try{var ref=window[name];void ref.length;}catch(_){',
  'try{Object.defineProperty(window,name,{configurable:true,value:createMemoryStorage()});}catch(__){}',
  '}',
  '}',
  'ensureSafeStorage("localStorage");',
  'ensureSafeStorage("sessionStorage");',
  'var livePort=null;',
  'var lastSentHeight=0;',
  'var rafPending=false;',
  'function measureHeight(){',
  'var body=document.body;',
  'var docEl=document.documentElement;',
  'var raw=Math.max(docEl?docEl.scrollHeight:0,body?body.scrollHeight:0,body?body.offsetHeight:0);',
  'return Math.min(MAX_H,Math.max(MIN_H,Math.ceil(raw)));',
  '}',
  'function reportHeight(){',
  'if(!livePort)return;',
  'var next=measureHeight();',
  'if(next===lastSentHeight)return;',
  'lastSentHeight=next;',
  'livePort.postMessage({type:"vb-sandbox-height",height:next});',
  '}',
  'function scheduleHeight(){',
  'if(rafPending)return;',
  'rafPending=true;',
  'window.requestAnimationFrame(function(){rafPending=false;reportHeight();});',
  '}',
  'function onLiveInit(ev){',
  'if(livePort)return;',
  'if(ev.source!==window.parent)return;',
  'var d=ev.data;',
  'if(!d||d.type!=="vb-sandbox-live-init"||d.token!==SANDBOX_TOKEN)return;',
  'var port=ev.ports&&ev.ports[0];',
  'if(!port)return;',
  'livePort=port;',
  'window.removeEventListener("message",onLiveInit);',
  'livePort.onmessage=function(portEv){',
  'var msg=portEv.data;',
  'if(!msg||typeof msg!=="object")return;',
  'if(msg.type==="vb-sandbox-theme"&&(msg.theme==="light"||msg.theme==="dark")){',
  'applyTheme(msg.theme);',
  'scheduleHeight();',
  '}',
  '};',
  'reportHeight();',
  '}',
  'window.addEventListener("message",onLiveInit);',
  'if(typeof ResizeObserver==="function"&&root){',
  'try{new ResizeObserver(scheduleHeight).observe(root);}catch(_){}',
  '}',
  'window.addEventListener("DOMContentLoaded",function(){',
  'if(document.body&&typeof ResizeObserver==="function"){',
  'try{new ResizeObserver(scheduleHeight).observe(document.body);}catch(_){}',
  '}',
  'scheduleHeight();',
  '});',
  'window.addEventListener("load",scheduleHeight);',
  'window.addEventListener("keydown",function(ev){',
  'if(ev&&ev.key==="Escape"&&livePort){',
  'livePort.postMessage({type:"vb-sandbox-escape"});',
  '}',
  '});',
  'window.parent.postMessage({type:"vb-sandbox-mounted",token:SANDBOX_TOKEN},"*");',
].join('');

function insertPreludeMarkup(rawHtml: string, preludeMarkup: string): string {
  const source = typeof rawHtml === 'string' ? rawHtml : '';

  const headMatch = source.match(/<head(?:\s[^>]*)?>/i);
  if (headMatch && headMatch.index !== undefined) {
    const insertAt = headMatch.index + headMatch[0].length;
    return source.slice(0, insertAt) + preludeMarkup + source.slice(insertAt);
  }

  const htmlMatch = source.match(/<html(?:\s[^>]*)?>/i);
  if (htmlMatch && htmlMatch.index !== undefined) {
    const insertAt = htmlMatch.index + htmlMatch[0].length;
    return `${source.slice(0, insertAt)}<head><meta charset="utf-8">${preludeMarkup}</head>${source.slice(insertAt)}`;
  }

  const doctypeMatch = source.match(/<!doctype[^>]*>/i);
  if (doctypeMatch && doctypeMatch.index !== undefined) {
    const insertAt = doctypeMatch.index + doctypeMatch[0].length;
    return `${source.slice(0, insertAt)}<html><head><meta charset="utf-8">${preludeMarkup}</head><body>${source.slice(insertAt)}</body></html>`;
  }

  return `<!doctype html><html><head><meta charset="utf-8">${preludeMarkup}</head><body>${source}</body></html>`;
}

export function injectSandboxPrelude(
  rawHtml: string,
  theme: SandboxThemeMode,
  token: string,
): string {
  const safeTheme = escapeInlineJson(normalizeSandboxTheme(theme));
  const safeToken = escapeInlineJson(token);
  const preludeMarkup =
    '<meta name="referrer" content="no-referrer">' +
    `<script>(function(){var INITIAL_THEME=${safeTheme};var SANDBOX_TOKEN=${safeToken};${SANDBOX_PRELUDE_BODY}})();</script>`;
  return insertPreludeMarkup(rawHtml, preludeMarkup);
}

/**
 * Builds the stateless bootstrap document served at /sandbox/html-runner.
 * Top-level visits remain empty; framed embeds must complete a MessageChannel
 * handshake with window.parent before any HTML is written into the document.
 */
export function buildHtmlSandboxRunnerDocument(): string {
  const safeRuntimeBody = escapeInlineJson(SANDBOX_PRELUDE_BODY);
  const runnerScript = [
    '(function(){',
    'if(window.self===window.top)return;',
    `var RUNTIME_BODY=${safeRuntimeBody};`,
    'var handledInit=false;',
    'function escapeJson(val){',
    'return JSON.stringify(val).replace(/</g,"\\\\u003c").replace(/\\u2028/g,"\\\\u2028").replace(/\\u2029/g,"\\\\u2029");',
    '}',
    'function insertPrelude(source,prelude){',
    'var headMatch=source.match(/<head(?:\\s[^>]*)?>/i);',
    'if(headMatch&&headMatch.index!==undefined){var at=headMatch.index+headMatch[0].length;return source.slice(0,at)+prelude+source.slice(at);}',
    'var htmlMatch=source.match(/<html(?:\\s[^>]*)?>/i);',
    'if(htmlMatch&&htmlMatch.index!==undefined){var at=htmlMatch.index+htmlMatch[0].length;return source.slice(0,at)+"<head><meta charset=\\"utf-8\\">"+prelude+"</head>"+source.slice(at);}',
    'var docMatch=source.match(/<!doctype[^>]*>/i);',
    'if(docMatch&&docMatch.index!==undefined){var at=docMatch.index+docMatch[0].length;return source.slice(0,at)+"<html><head><meta charset=\\"utf-8\\">"+prelude+"</head><body>"+source.slice(at)+"</body></html>";}',
    'return "<!doctype html><html><head><meta charset=\\"utf-8\\">"+prelude+"</head><body>"+source+"</body></html>";',
    '}',
    'window.addEventListener("message",function onInit(event){',
    'if(handledInit)return;',
    'if(event.source!==window.parent)return;',
    'var data=event.data;',
    'if(!data||data.type!=="vb-sandbox-init")return;',
    'var port=event.ports&&event.ports[0];',
    'if(!port)return;',
    'handledInit=true;',
    'window.removeEventListener("message",onInit);',
    'port.onmessage=function(msgEvent){',
    'var payload=msgEvent.data;',
    'if(!payload||payload.type!=="vb-sandbox-render")return;',
    'if(typeof payload.html!=="string")return;',
    'if(payload.theme!=="light"&&payload.theme!=="dark")return;',
    'if(typeof payload.token!=="string"||payload.token.length<16)return;',
    'port.onmessage=null;',
    'try{port.close();}catch(_){}',
    'var prelude="<meta name=\\"referrer\\" content=\\"no-referrer\\"><script>(function(){var INITIAL_THEME="+escapeJson(payload.theme)+";var SANDBOX_TOKEN="+escapeJson(payload.token)+";"+RUNTIME_BODY+"})();<\\/script>";',
    'var prepared=insertPrelude(payload.html,prelude);',
    'document.open();',
    'document.write(prepared);',
    'document.close();',
    '};',
    '});',
    'window.parent.postMessage({type:"vb-sandbox-boot"},"*");',
    '})();',
  ].join('');

  return [
    '<!doctype html>',
    '<html>',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="referrer" content="no-referrer">',
    '<meta name="robots" content="noindex, nofollow">',
    '</head>',
    '<body>',
    `<script>${runnerScript}</script>`,
    '</body>',
    '</html>',
  ].join('');
}

function escapeHtmlAttribute(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/**
 * Builds the trusted host frame served at /sandbox/html-host.
 * It locks subframe navigation down to the exact /sandbox/html-runner URL before
 * mounting the inner opaque sandbox iframe, then tightens frame-src to 'none'
 * once the bootstrapper signals readiness and bridges handshake channels cleanly.
 */
export function buildHtmlSandboxHostDocument(nonce: string): string {
  const safeNonce = sanitizeSandboxNonce(nonce);
  const safeRunnerPath = escapeInlineJson(HTML_SANDBOX_RUNNER_PATH);
  const hostScript = [
    '(function(){',
    'if(window.self===window.top)return;',
    'var selfOrigin=window.location.origin;',
    `var RUNNER_PATH=${safeRunnerPath};`,
    'var initialMeta=document.createElement("meta");',
    'initialMeta.httpEquiv="Content-Security-Policy";',
    'initialMeta.content="frame-src "+selfOrigin+RUNNER_PATH;',
    'document.head.appendChild(initialMeta);',
    'var inner=document.createElement("iframe");',
    'inner.setAttribute("sandbox","allow-scripts");',
    'inner.setAttribute("referrerpolicy","no-referrer");',
    'inner.setAttribute("style","display:block;width:100%;height:100%;border:0;margin:0;padding:0;background:transparent;");',
    'inner.src=RUNNER_PATH;',
    'document.body.appendChild(inner);',
    'var bootForwarded=false;',
    'window.addEventListener("message",function(event){',
    'var data=event.data;',
    'if(!data||typeof data!=="object")return;',
    'if(event.source===inner.contentWindow){',
    'if(data.type==="vb-sandbox-boot"&&!bootForwarded){',
    'bootForwarded=true;',
    'var lockMeta=document.createElement("meta");',
    'lockMeta.httpEquiv="Content-Security-Policy";',
    'lockMeta.content="frame-src \'none\'";',
    'document.head.appendChild(lockMeta);',
    'window.parent.postMessage({type:"vb-sandbox-boot"},selfOrigin);',
    'return;',
    '}',
    'if(data.type==="vb-sandbox-mounted"&&typeof data.token==="string"&&data.token.length>=16){',
    'window.parent.postMessage({type:"vb-sandbox-mounted",token:data.token},selfOrigin);',
    '}',
    'return;',
    '}',
    'if(event.source===window.parent&&event.origin===selfOrigin){',
    'var port=event.ports&&event.ports[0];',
    'if(!port||!inner.contentWindow)return;',
    'if(data.type==="vb-sandbox-init"){',
    'inner.contentWindow.postMessage({type:"vb-sandbox-init"},"*",[port]);',
    'return;',
    '}',
    'if(data.type==="vb-sandbox-live-init"&&typeof data.token==="string"&&data.token.length>=16){',
    'inner.contentWindow.postMessage({type:"vb-sandbox-live-init",token:data.token},"*",[port]);',
    '}',
    '}',
    '});',
    '})();',
  ].join('');

  return [
    '<!doctype html>',
    '<html>',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="referrer" content="no-referrer">',
    '<meta name="robots" content="noindex, nofollow">',
    '<style>html,body{margin:0;padding:0;width:100%;height:100%;overflow:hidden;background:transparent;}</style>',
    '</head>',
    '<body>',
    `<script nonce="${escapeHtmlAttribute(safeNonce)}">${hostScript}</script>`,
    '</body>',
    '</html>',
  ].join('');
}
