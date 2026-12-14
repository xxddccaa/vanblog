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
  'var ERR_ENABLED=typeof REPORT_ERRORS!=="undefined"&&REPORT_ERRORS===true;',
  'var ERR_MAX_MSG=512;',
  'var ERR_PRE_MAX=10;',
  'var ERR_MAX_TOTAL=100;',
  'var ERR_RATE_MAX=5;',
  'var ERR_RATE_WINDOW=1000;',
  'var errCounts=Object.create(null);',
  'var errUnique=0;',
  'var preErrQueue=[];',
  'var sentErrCount=0;',
  'var rateTimestamps=[];',
  'var flushTimer=null;',
  'function sanitizeErrText(val){',
  'try{',
  'var str=String(val==null?"":val).replace(/[\\u0000-\\u001f\\u007f]+/g," ").trim();',
  'return str.length>ERR_MAX_MSG?str.slice(0,ERR_MAX_MSG-3)+"...":str;',
  '}catch(_){return "Unknown error";}',
  '}',
  'function toPositiveIntOrNull(val){',
  'return typeof val==="number"&&isFinite(val)&&val>0?Math.floor(val):null;',
  '}',
  'function canSendErrorNow(){',
  'if(sentErrCount>=ERR_MAX_TOTAL)return false;',
  'var now=Date.now();',
  'while(rateTimestamps.length&&now-rateTimestamps[0]>=ERR_RATE_WINDOW){rateTimestamps.shift();}',
  'if(rateTimestamps.length>=ERR_RATE_MAX)return false;',
  'rateTimestamps.push(now);',
  'sentErrCount+=1;',
  'return true;',
  '}',
  'function scheduleErrorFlush(){',
  'if(flushTimer||!preErrQueue.length||!livePort||sentErrCount>=ERR_MAX_TOTAL)return;',
  'flushTimer=window.setTimeout(function(){flushTimer=null;flushBufferedErrors();},ERR_RATE_WINDOW+20);',
  '}',
  'function flushBufferedErrors(){',
  'if(!ERR_ENABLED||!livePort||!preErrQueue.length)return;',
  'while(preErrQueue.length&&canSendErrorNow()){',
  'livePort.postMessage(preErrQueue.shift().payload);',
  '}',
  'if(preErrQueue.length&&sentErrCount<ERR_MAX_TOTAL){scheduleErrorFlush();}',
  '}',
  'function recordAndDispatchError(kind,msg,line,col){',
  'if(!ERR_ENABLED)return;',
  'var safeKind=kind==="unhandledrejection"?"unhandledrejection":"error";',
  'var safeMsg=sanitizeErrText(msg||"Unknown error")||"Unknown error";',
  'var safeLine=toPositiveIntOrNull(line);',
  'var safeCol=toPositiveIntOrNull(col);',
  'var key=JSON.stringify([safeKind,safeMsg,safeLine,safeCol]);',
  'var isNew=!Object.prototype.hasOwnProperty.call(errCounts,key);',
  'if(isNew){',
  'if(errUnique>=ERR_MAX_TOTAL)return;',
  'errUnique+=1;',
  'errCounts[key]=1;',
  '}else{',
  'errCounts[key]+=1;',
  '}',
  'var payload={',
  'type:"vb-sandbox-error",',
  'version:1,',
  'kind:safeKind,',
  'message:safeMsg,',
  'line:safeLine,',
  'column:safeCol,',
  'count:errCounts[key]',
  '};',
  'if(!livePort){',
  'for(var qi=0;qi<preErrQueue.length;qi++){',
  'if(preErrQueue[qi].key===key){preErrQueue[qi].payload=payload;return;}',
  '}',
  'if(preErrQueue.length<ERR_PRE_MAX){preErrQueue.push({key:key,payload:payload});}',
  'return;',
  '}',
  'if(canSendErrorNow()){livePort.postMessage(payload);}',
  '}',
  'if(ERR_ENABLED){',
  'window.addEventListener("error",function(ev){',
  'try{',
  'var msg=ev&&typeof ev.message==="string"&&ev.message?ev.message:(ev&&ev.error&&ev.error.message?ev.error.message:"Script execution error");',
  'var line=ev&&typeof ev.lineno==="number"?ev.lineno:null;',
  'var col=ev&&typeof ev.colno==="number"?ev.colno:null;',
  'recordAndDispatchError("error",msg,line,col);',
  '}catch(_){}',
  '});',
  'window.addEventListener("unhandledrejection",function(ev){',
  'try{',
  'var reason=ev?ev.reason:undefined;',
  'var msg="Unhandled promise rejection";',
  'if(typeof reason==="string"){msg=reason||msg;}',
  'else if(reason&&typeof reason==="object"&&typeof reason.message==="string"){msg=reason.message||msg;}',
  'else if(reason!==undefined){msg=sanitizeErrText(reason)||msg;}',
  'recordAndDispatchError("unhandledrejection",msg,null,null);',
  '}catch(_){}',
  '});',
  '}',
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
  'return;',
  '}',
  'if(msg.type==="vb-sandbox-measure"){',
  'lastSentHeight=0;',
  'scheduleHeight();',
  '}',
  '};',
  'reportHeight();',
  'flushBufferedErrors();',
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
  // Lowercase ASCII only so 1:1 UTF-16 character offsets stay valid for non-ASCII letters like İ.
  const lower = source.replace(/[A-Z]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) + 32));
  const len = lower.length;
  let i = 0;
  let headEnd = -1;
  let htmlEnd = -1;
  let doctypeEnd = -1;
  let firstScriptStart = -1;

  const isBoundary = (code: number) =>
    Number.isNaN(code) ||
    code === 62 ||
    code === 47 ||
    code === 32 ||
    code === 9 ||
    code === 10 ||
    code === 13 ||
    code === 12;

  while (i < len) {
    if (lower.startsWith('<!--', i)) {
      const commentEnd = lower.indexOf('-->', i + 4);
      if (commentEnd === -1) break;
      i = commentEnd + 3;
      continue;
    }
    if (lower.startsWith('<?', i)) {
      const piEnd = lower.indexOf('?>', i + 2);
      if (piEnd === -1) break;
      i = piEnd + 2;
      continue;
    }
    if (lower.charCodeAt(i) !== 60) {
      i += 1;
      continue;
    }
    const j = i + 1;
    let tagName = '';
    for (const candidate of ['head', 'html', '!doctype', 'script', 'style']) {
      if (lower.startsWith(candidate, j) && isBoundary(lower.charCodeAt(j + candidate.length))) {
        tagName = candidate;
        break;
      }
    }
    let k = j;
    let quote = 0;
    while (k < len) {
      const ch = lower.charCodeAt(k);
      if (quote) {
        if (ch === quote) quote = 0;
      } else if (ch === 34 || ch === 39) {
        quote = ch;
      } else if (ch === 62) {
        break;
      }
      k += 1;
    }
    if (k >= len) break;
    const tagEnd = k + 1;
    if (tagName === 'script' || tagName === 'style') {
      if (tagName === 'script' && firstScriptStart === -1) {
        firstScriptStart = i;
      }
      const closeIdx = lower.indexOf(`</${tagName}`, tagEnd);
      if (closeIdx === -1) break;
      const closeEnd = lower.indexOf('>', closeIdx + 2 + tagName.length);
      i = closeEnd === -1 ? len : closeEnd + 1;
      continue;
    }
    if (tagName === 'head') {
      headEnd = tagEnd;
      break;
    }
    if (tagName === 'html' && htmlEnd === -1) {
      htmlEnd = tagEnd;
    } else if (tagName === '!doctype' && doctypeEnd === -1) {
      doctypeEnd = tagEnd;
    }
    i = tagEnd;
  }

  if (headEnd !== -1) {
    if (firstScriptStart !== -1 && firstScriptStart < headEnd) {
      return source.slice(0, firstScriptStart) + preludeMarkup + source.slice(firstScriptStart);
    }
    return source.slice(0, headEnd) + preludeMarkup + source.slice(headEnd);
  }
  if (htmlEnd !== -1) {
    if (firstScriptStart !== -1 && firstScriptStart < htmlEnd) {
      return source.slice(0, firstScriptStart) + preludeMarkup + source.slice(firstScriptStart);
    }
    return `${source.slice(0, htmlEnd)}<head><meta charset="utf-8">${preludeMarkup}</head>${source.slice(htmlEnd)}`;
  }
  if (doctypeEnd !== -1) {
    if (firstScriptStart !== -1 && firstScriptStart < doctypeEnd) {
      return source.slice(0, firstScriptStart) + preludeMarkup + source.slice(firstScriptStart);
    }
    return `${source.slice(0, doctypeEnd)}<html><head><meta charset="utf-8">${preludeMarkup}</head><body>${source.slice(doctypeEnd)}</body></html>`;
  }

  return `<!doctype html><html><head><meta charset="utf-8">${preludeMarkup}</head><body>${source}</body></html>`;
}

export function injectSandboxPrelude(
  rawHtml: string,
  theme: SandboxThemeMode,
  token: string,
  reportErrors = false,
): string {
  const safeTheme = escapeInlineJson(normalizeSandboxTheme(theme));
  const safeToken = escapeInlineJson(token);
  const safeReport = reportErrors ? 'true' : 'false';
  const preludeMarkup =
    '<meta name="referrer" content="no-referrer">' +
    `<script>(function(){var INITIAL_THEME=${safeTheme};var SANDBOX_TOKEN=${safeToken};var REPORT_ERRORS=${safeReport};${SANDBOX_PRELUDE_BODY}})();</script>`;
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
    'function isBoundary(c){return c!==c||c===62||c===47||c===32||c===9||c===10||c===13||c===12;}',
    'function insertPrelude(source,prelude){',
    'var lower=source.replace(/[A-Z]/g,function(ch){return String.fromCharCode(ch.charCodeAt(0)+32);}),len=lower.length,i=0,headEnd=-1,htmlEnd=-1,docEnd=-1,firstScriptStart=-1;',
    'while(i<len){',
    'if(lower.indexOf("<!--",i)===i){var ce=lower.indexOf("-->",i+4);if(ce===-1)break;i=ce+3;continue;}',
    'if(lower.indexOf("<?",i)===i){var pe=lower.indexOf("?>",i+2);if(pe===-1)break;i=pe+2;continue;}',
    'if(lower.charCodeAt(i)!==60){i++;continue;}',
    'var j=i+1,tag="",tags=["head","html","!doctype","script","style"];',
    'for(var t=0;t<tags.length;t++){var cand=tags[t];if(lower.indexOf(cand,j)===j&&isBoundary(lower.charCodeAt(j+cand.length))){tag=cand;break;}}',
    'var k=j,quote=0;',
    'while(k<len){var ch=lower.charCodeAt(k);if(quote){if(ch===quote)quote=0;}else if(ch===34||ch===39){quote=ch;}else if(ch===62){break;}k++;}',
    'if(k>=len)break;',
    'var end=k+1;',
    'if(tag==="script"||tag==="style"){if(tag==="script"&&firstScriptStart===-1){firstScriptStart=i;}var ci=lower.indexOf("</"+tag,end);if(ci===-1)break;var ce2=lower.indexOf(">",ci+2+tag.length);i=ce2===-1?len:ce2+1;continue;}',
    'if(tag==="head"){headEnd=end;break;}',
    'if(tag==="html"&&htmlEnd===-1){htmlEnd=end;}else if(tag==="!doctype"&&docEnd===-1){docEnd=end;}',
    'i=end;',
    '}',
    'if(headEnd!==-1){if(firstScriptStart!==-1&&firstScriptStart<headEnd){return source.slice(0,firstScriptStart)+prelude+source.slice(firstScriptStart);}return source.slice(0,headEnd)+prelude+source.slice(headEnd);}',
    'if(htmlEnd!==-1){if(firstScriptStart!==-1&&firstScriptStart<htmlEnd){return source.slice(0,firstScriptStart)+prelude+source.slice(firstScriptStart);}return source.slice(0,htmlEnd)+"<head><meta charset=\\"utf-8\\">"+prelude+"</head>"+source.slice(htmlEnd);}',
    'if(docEnd!==-1){if(firstScriptStart!==-1&&firstScriptStart<docEnd){return source.slice(0,firstScriptStart)+prelude+source.slice(firstScriptStart);}return source.slice(0,docEnd)+"<html><head><meta charset=\\"utf-8\\">"+prelude+"</head><body>"+source.slice(docEnd)+"</body></html>";}',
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
    'var reportErrors=payload.reportErrors===true;',
    'port.onmessage=null;',
    'try{port.close();}catch(_){}',
    'var prelude="<meta name=\\"referrer\\" content=\\"no-referrer\\"><script>(function(){var INITIAL_THEME="+escapeJson(payload.theme)+";var SANDBOX_TOKEN="+escapeJson(payload.token)+";var REPORT_ERRORS="+(reportErrors?"true":"false")+";"+RUNTIME_BODY+"})();<\\/script>";',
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
