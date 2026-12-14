export const HTML_SANDBOX_RUNNER_PATH = '/sandbox/html-runner';
export const HTML_SANDBOX_MIN_HEIGHT = 180;
export const HTML_SANDBOX_MAX_HEIGHT = 2400;

export type SandboxThemeMode = 'light' | 'dark';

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
