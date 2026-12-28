import {
  HTML_SANDBOX_HOST_PATH,
  HTML_SANDBOX_MAX_HEIGHT,
  HTML_SANDBOX_MIN_HEIGHT,
  type SandboxDarkAdaptMode,
  type SandboxThemeMode,
  type SandboxThemeTokens,
  clampSandboxHeight,
  normalizeSandboxDarkAdapt,
  normalizeSandboxTheme,
} from './htmlPreviewMeta.js';

export {
  HTML_SANDBOX_HOST_PATH,
  HTML_SANDBOX_MAX_HEIGHT,
  HTML_SANDBOX_MIN_HEIGHT,
  type SandboxDarkAdaptMode,
  type SandboxThemeMode,
  type SandboxThemeTokens,
  clampSandboxHeight,
  normalizeSandboxDarkAdapt,
  normalizeSandboxTheme,
};

export const HTML_SANDBOX_RUNNER_PATH = '/sandbox/html-runner';
export const HTML_SANDBOX_IMMUTABLE_CACHE_CONTROL = 'public, max-age=31536000, immutable';
export const HTML_SANDBOX_NO_STORE_CACHE_CONTROL = 'no-store';

const DEFAULT_DARK_TOKENS = {
  bg: '#0b1120',
  surface: '#111827',
  ink: '#e2e8f0',
  border: 'rgba(148,163,184,0.24)',
};

// Pure-JS FIPS 180-4 SHA-256 keeps hash/version computation synchronous across Node, Edge, and browsers.
const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function sha256Digest(input: string): Uint8Array {
  const bytes = new TextEncoder().encode(input);
  const bitLen = bytes.length * 8;
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(bytes);
  padded[bytes.length] = 0x80;

  const view = new DataView(padded.buffer);
  const highBits = Math.floor(bitLen / 0x100000000);
  const lowBits = bitLen >>> 0;
  view.setUint32(paddedLen - 8, highBits, false);
  view.setUint32(paddedLen - 4, lowBits, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;
  const w = new Uint32Array(64);

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i += 1) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i += 1) {
      const s0 =
        ((w[i - 15] >>> 7) | (w[i - 15] << 25)) ^
        ((w[i - 15] >>> 18) | (w[i - 15] << 14)) ^
        (w[i - 15] >>> 3);
      const s1 =
        ((w[i - 2] >>> 17) | (w[i - 2] << 15)) ^
        ((w[i - 2] >>> 19) | (w[i - 2] << 13)) ^
        (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i += 1) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  const out = new Uint8Array(32);
  const outView = new DataView(out.buffer);
  outView.setUint32(0, h0, false);
  outView.setUint32(4, h1, false);
  outView.setUint32(8, h2, false);
  outView.setUint32(12, h3, false);
  outView.setUint32(16, h4, false);
  outView.setUint32(20, h5, false);
  outView.setUint32(24, h6, false);
  outView.setUint32(28, h7, false);
  return out;
}

const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function bytesToBase64(bytes: Uint8Array): string {
  // Pure-JS base64 avoids jsdom/realm btoa quirks when computing module-level CSP hashes.
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i];
    const has1 = i + 1 < bytes.length;
    const has2 = i + 2 < bytes.length;
    const b1 = has1 ? bytes[i + 1] : 0;
    const b2 = has2 ? bytes[i + 2] : 0;
    const triplet = (b0 << 16) | (b1 << 8) | b2;
    out += BASE64_ALPHABET[(triplet >>> 18) & 0x3f];
    out += BASE64_ALPHABET[(triplet >>> 12) & 0x3f];
    out += has1 ? BASE64_ALPHABET[(triplet >>> 6) & 0x3f] : '=';
    out += has2 ? BASE64_ALPHABET[triplet & 0x3f] : '=';
  }
  return out;
}

function sha256ShortHex(input: string, hexLength = 16): string {
  const digest = sha256Digest(input);
  let hex = '';
  for (let i = 0; i < digest.length && hex.length < hexLength; i += 1) {
    hex += digest[i].toString(16).padStart(2, '0');
  }
  return hex.slice(0, hexLength);
}

export function sanitizeSandboxNonce(raw: unknown): string {
  if (typeof raw === 'string' && /^[A-Za-z0-9+/=_-]{16,128}$/.test(raw)) {
    return raw;
  }
  return btoa(crypto.randomUUID());
}

const HTML_SANDBOX_RUNNER_CSP = [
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

export const buildHtmlSandboxContentSecurityPolicy = () => HTML_SANDBOX_RUNNER_CSP;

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
  'var BASE_STYLE_ID="vb-sandbox-base-theme";',
  'var ADAPT_STYLE_ID="vb-sandbox-dark-adapt";',
  `var DEF_BG=${JSON.stringify(DEFAULT_DARK_TOKENS.bg)};`,
  `var DEF_SURFACE=${JSON.stringify(DEFAULT_DARK_TOKENS.surface)};`,
  `var DEF_INK=${JSON.stringify(DEFAULT_DARK_TOKENS.ink)};`,
  `var DEF_BORDER=${JSON.stringify(DEFAULT_DARK_TOKENS.border)};`,
  'var HEX_COLOR_RE=/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;',
  'var RGB_COLOR_RE=/^rgba?\\(\\s*(?:\\d{1,3}(?:\\.\\d+)?\\s*,\\s*\\d{1,3}(?:\\.\\d+)?\\s*,\\s*\\d{1,3}(?:\\.\\d+)?(?:\\s*,\\s*(?:0|1|0?\\.\\d+|\\d{1,3}%))?|\\d{1,3}(?:\\.\\d+)?%\\s*,\\s*\\d{1,3}(?:\\.\\d+)?%\\s*,\\s*\\d{1,3}(?:\\.\\d+)?%(?:\\s*,\\s*(?:0|1|0?\\.\\d+|\\d{1,3}%))?|\\d{1,3}(?:\\.\\d+)?%?\\s+\\d{1,3}(?:\\.\\d+)?%?\\s+\\d{1,3}(?:\\.\\d+)?%?(?:\\s*\\/\\s*(?:0|1|0?\\.\\d+|\\d{1,3}%))?)\\s*\\)$/;',
  'var DARK_SELECTOR_RE=/\\[data-theme\\s*=\\s*["\']?dark["\']?(?:\\s+[is])?\\s*\\]|(?:^|[\\s,>~+(])(?:html|body|:root)(?:\\.[A-Za-z0-9_-]+)*\\.dark(?=$|[\\s,.:#\\[>~+)])/i;',
  'var DARK_MEDIA_RE=/prefers-color-scheme\\s*:\\s*dark/i;',
  'var SKIP_TAGS={SCRIPT:1,STYLE:1,META:1,LINK:1,NOSCRIPT:1,TEMPLATE:1,IMG:1,VIDEO:1,PICTURE:1,CANVAS:1,SVG:1,IFRAME:1};',
  'var BASE_DARK_COLOR_CSS="@layer vb-sandbox-base{:where(html[data-theme=\\"dark\\"]:not([data-vb-dark-adapt=\\"invert\\"])){color:var(--vb-ink);}}";',
  'var BASE_DARK_BG_CSS="@layer vb-sandbox-base{:where(html[data-theme=\\"dark\\"]:not([data-vb-dark-adapt=\\"invert\\"])){background-color:var(--vb-bg);}}";',
  'var ADAPT_INVERT_CSS="html[data-vb-dark-adapt=\\"invert\\"]{background-color:#ffffff!important;color:#000000;filter:invert(1) hue-rotate(180deg);}html[data-vb-dark-adapt=\\"invert\\"] img,html[data-vb-dark-adapt=\\"invert\\"] video{filter:invert(1) hue-rotate(180deg);}";',
  'function normalizeAdapt(mode){return mode==="auto"||mode==="base"||mode==="invert"||mode==="off"?mode:"auto";}',
  'function sanitizeColor(val){if(typeof val!=="string")return "";var s=val.trim();if(!s||s.length>64)return "";if(!HEX_COLOR_RE.test(s)&&!RGB_COLOR_RE.test(s))return "";if(typeof window!=="undefined"&&window.CSS&&typeof window.CSS.supports==="function"){try{if(!window.CSS.supports("color",s))return "";}catch(_){}}return s;}',
  'var currentTheme=INITIAL_THEME==="dark"?"dark":"light";',
  'var currentDarkAdapt=typeof INITIAL_DARK_ADAPT!=="undefined"?normalizeAdapt(INITIAL_DARK_ADAPT):"auto";',
  'var currentTokens=typeof INITIAL_TOKENS!=="undefined"&&INITIAL_TOKENS&&typeof INITIAL_TOKENS==="object"?INITIAL_TOKENS:null;',
  'var effectiveAdapt="off";',
  'var autoDetected=false;',
  'var lastReportedEffective="";',
  'var lastReportedAuto=null;',
  'var livePort=null;',
  'var isApplyingTheme=false;',
  'var styleObserver=null;',
  'var observedHead=null;',
  'var observedBody=null;',
  'var observedRoot=null;',
  'var resizeListening=false;',
  'var recheckTimer=null;',
  'var postLoadTimer=null;',
  'var transitionTimer=null;',
  'function ensureStyleEl(id,prepend){',
  'if(!document||!document.createElement)return null;',
  'var el=document.getElementById(id);',
  'if(!el){el=document.createElement("style");el.id=id;var host=document.head||root;if(host){if(prepend&&host.firstChild)host.insertBefore(el,host.firstChild);else host.appendChild(el);}}',
  'return el;',
  '}',
  'function applyTokenVars(mode,tokens){',
  'if(!root||!root.style)return;',
  'var src=tokens&&typeof tokens==="object"?tokens:null;',
  'var pairs=[["--vb-bg","bg",DEF_BG],["--vb-surface","surface",DEF_SURFACE],["--vb-ink","ink",DEF_INK],["--vb-border","border",DEF_BORDER]];',
  'for(var i=0;i<pairs.length;i++){',
  'var prop=pairs[i][0],key=pairs[i][1],fallback=pairs[i][2];',
  'var clean=src?sanitizeColor(src[key]):"";',
  'if(clean){if(root.style.getPropertyValue(prop)!==clean)root.style.setProperty(prop,clean);}',
  'else if(mode==="dark"){if(root.style.getPropertyValue(prop)!==fallback)root.style.setProperty(prop,fallback);}',
  'else{if(root.style.getPropertyValue(prop))root.style.removeProperty(prop);}',
  '}',
  '}',
  'function parseChannel(token,max){',
  'var num=parseFloat(token);',
  'if(!isFinite(num))return NaN;',
  'return token.charAt(token.length-1)==="%"?num*max/100:num;',
  '}',
  'function parseColorRgba(raw){',
  'if(typeof raw!=="string")return null;',
  'var s=raw.trim().toLowerCase();',
  'if(!s||s==="transparent")return{r:0,g:0,b:0,a:0};',
  'var m=s.match(/^rgba?\\(([^)]+)\\)$/);',
  'if(!m)return null;',
  'var parts=m[1].trim().split(/[\\s,/]+/).filter(Boolean);',
  'if(parts.length<3)return null;',
  'var r=parseChannel(parts[0],255),g=parseChannel(parts[1],255),b=parseChannel(parts[2],255);',
  'var a=parts.length>=4?parseChannel(parts[3],1):1;',
  'if(!isFinite(r)||!isFinite(g)||!isFinite(b)||!isFinite(a))return null;',
  'return{r:Math.max(0,Math.min(255,r)),g:Math.max(0,Math.min(255,g)),b:Math.max(0,Math.min(255,b)),a:Math.max(0,Math.min(1,a))};',
  '}',
  'function calcLum(c){return(0.2126*c.r+0.7152*c.g+0.0722*c.b)/255;}',
  'function rulesHaveDarkSupport(rules){',
  'if(!rules)return false;',
  'for(var i=0;i<rules.length;i++){',
  'try{',
  'var r=rules[i];',
  'if(!r)continue;',
  'if(typeof r.selectorText==="string"&&DARK_SELECTOR_RE.test(r.selectorText))return true;',
  'var cond=typeof r.conditionText==="string"?r.conditionText:(r.media&&typeof r.media.mediaText==="string"?r.media.mediaText:"");',
  'if(cond&&DARK_MEDIA_RE.test(cond))return true;',
  'if(r.cssRules&&r.cssRules.length&&rulesHaveDarkSupport(r.cssRules))return true;',
  '}catch(_){}',
  '}',
  'return false;',
  '}',
  'function hasExplicitDarkStyles(){',
  'var sheets=document.styleSheets;',
  'if(!sheets)return false;',
  'for(var i=0;i<sheets.length;i++){',
  'try{',
  'var sh=sheets[i];',
  'var owner=sh&&sh.ownerNode;',
  'if(owner&&(owner.id===BASE_STYLE_ID||owner.id===ADAPT_STYLE_ID))continue;',
  'if(rulesHaveDarkSupport(sh.cssRules))return true;',
  '}catch(_){}',
  '}',
  'return false;',
  '}',
  'function getElRect(el){',
  'if(!el||typeof el.getBoundingClientRect!=="function")return null;',
  'try{return el.getBoundingClientRect();}catch(_){return null;}',
  '}',
  'function getBgTransitionWaitMs(el){',
  'if(!el||typeof el.getAnimations!=="function")return 0;',
  'var maxMs=0;',
  'try{',
  'var anims=el.getAnimations();',
  'for(var i=0;i<anims.length;i++){',
  'var a=anims[i];',
  'if(!a||a.playState!=="running"||a.transitionProperty!=="background-color")continue;',
  'var timing=a.effect&&typeof a.effect.getComputedTiming==="function"?a.effect.getComputedTiming():null;',
  'var end=timing&&typeof timing.endTime==="number"?timing.endTime:0;',
  'var cur=typeof a.currentTime==="number"?a.currentTime:0;',
  'var rem=end-cur;',
  'if(isFinite(rem)&&rem>maxMs)maxMs=rem;',
  '}',
  '}catch(_){}',
  'return maxMs>0?Math.min(2000,Math.ceil(maxMs)+40):0;',
  '}',
  'function scheduleTransitionRecheck(waitMs){',
  'if(transitionTimer){window.clearTimeout(transitionTimer);transitionTimer=null;}',
  'if(!waitMs||currentTheme!=="dark")return;',
  'if(currentDarkAdapt==="auto"){',
  'transitionTimer=window.setTimeout(function(){transitionTimer=null;if(currentTheme==="dark"&&currentDarkAdapt==="auto")recheckAutoAdapt();},waitMs);',
  '}else if(currentDarkAdapt==="off"){',
  'transitionTimer=window.setTimeout(function(){transitionTimer=null;if(currentTheme==="dark"&&currentDarkAdapt==="off")syncNonAutoState();},waitMs);',
  '}',
  '}',
  'function sampleBgState(baseEl,adaptEl){',
  'if(!root||!document.body||typeof window.getComputedStyle!=="function")return null;',
  'var prevBase=baseEl?baseEl.disabled:false;',
  'var prevAdapt=adaptEl?adaptEl.disabled:false;',
  'if(baseEl)baseEl.disabled=true;',
  'if(adaptEl)adaptEl.disabled=true;',
  'try{',
  'var rootCs=window.getComputedStyle(root);',
  'var bodyCs=window.getComputedStyle(document.body);',
  'var rootBg=parseColorRgba(rootCs.backgroundColor);',
  'var bodyBg=parseColorRgba(bodyCs.backgroundColor);',
  'var rootOpaque=!!(rootBg&&rootBg.a>=0.7);',
  'var bodyOpaque=!!(bodyBg&&bodyBg.a>=0.7);',
  'var hasCanvasBg=rootOpaque||bodyOpaque;',
  'var rootRect=getElRect(root);',
  'var bodyRect=getElRect(document.body);',
  'var hasLayout=!!(rootRect&&(rootRect.width>0||rootRect.height>0));',
  'var vpW=(window.innerWidth||0)||(rootRect?rootRect.width:0);',
  'var vpH=(window.innerHeight||0)||(rootRect?rootRect.height:0);',
  'var bodyCovers=!hasLayout||!!(bodyRect&&vpW>0&&vpH>0&&bodyRect.width>=vpW*0.8&&bodyRect.height>=vpH*0.8);',
  'if(bodyOpaque&&(bodyCovers||!rootOpaque)){return{tone:calcLum(bodyBg)<0.5?"dark":(calcLum(bodyBg)>=0.72?"light":"neutral"),hasCanvasBg:true,waitMs:0};}',
  'if(rootOpaque){return{tone:calcLum(rootBg)<0.5?"dark":(calcLum(rootBg)>=0.72?"light":"neutral"),hasCanvasBg:true,waitMs:0};}',
  'if(bodyOpaque){return{tone:calcLum(bodyBg)<0.5?"dark":(calcLum(bodyBg)>=0.72?"light":"neutral"),hasCanvasBg:true,waitMs:0};}',
  'var queue=[];',
  'var initKids=document.body.children||[];',
  'for(var qi=0;qi<initKids.length;qi++){queue.push({el:initKids[qi],depth:0});}',
  'var checked=0;',
  'var visited=0;',
  'var maxChildWaitMs=0;',
  'while(queue.length&&checked<16&&visited<48){',
  'var item=queue.shift();',
  'visited+=1;',
  'var ch=item.el;',
  'if(!ch||SKIP_TAGS[String(ch.tagName||"").toUpperCase()])continue;',
  'var cs=window.getComputedStyle(ch);',
  'if(cs.display==="none")continue;',
  'var op=parseFloat(cs.opacity);',
  'if(isFinite(op)&&op<=0.05)continue;',
  'var rect=getElRect(ch);',
  'var canSample=cs.visibility!=="hidden"&&cs.display!=="contents"&&(!hasLayout||!!(rect&&rect.width>=100&&rect.height>=24));',
  'if(canSample){',
  'checked+=1;',
  'var cw=getBgTransitionWaitMs(ch);',
  'if(cw>maxChildWaitMs)maxChildWaitMs=cw;',
  'var chBg=parseColorRgba(cs.backgroundColor);',
  'if(chBg&&chBg.a>=0.7){return{tone:calcLum(chBg)<0.5?"dark":(calcLum(chBg)>=0.72?"light":"neutral"),hasCanvasBg:hasCanvasBg,waitMs:maxChildWaitMs};}',
  '}',
  'if(item.depth<4){var subKids=ch.children||[];for(var sk=0;sk<subKids.length;sk++){queue.push({el:subKids[sk],depth:item.depth+1});}}',
  '}',
  'return{tone:"transparent",hasCanvasBg:hasCanvasBg,waitMs:maxChildWaitMs};',
  '}catch(_){return null;}finally{',
  'if(baseEl)baseEl.disabled=prevBase;',
  'if(adaptEl)adaptEl.disabled=prevAdapt;',
  '}',
  '}',
  'function isOwnStyleNode(node){',
  'return !!(node&&(node.id===BASE_STYLE_ID||node.id===ADAPT_STYLE_ID));',
  '}',
  'function isAuthorStyleTextNode(node){',
  'var parent=node&&node.parentNode;',
  'return !!(parent&&String(parent.tagName||"").toUpperCase()==="STYLE"&&!isOwnStyleNode(parent));',
  '}',
  'function scheduleAutoRecheck(){',
  'if(currentTheme!=="dark"||currentDarkAdapt!=="auto")return;',
  'if(recheckTimer)return;',
  'recheckTimer=window.setTimeout(function(){recheckTimer=null;if(currentTheme==="dark"&&currentDarkAdapt==="auto"&&!isApplyingTheme){recheckAutoAdapt();}},150);',
  '}',
  'function syncStyleObserver(){',
  'var want=currentTheme==="dark"&&currentDarkAdapt==="auto";',
  'if(!want){',
  'if(styleObserver){styleObserver.disconnect();styleObserver=null;observedHead=null;observedBody=null;observedRoot=null;}',
  'if(resizeListening){window.removeEventListener("resize",scheduleAutoRecheck);resizeListening=false;}',
  'if(recheckTimer){window.clearTimeout(recheckTimer);recheckTimer=null;}',
  'if(postLoadTimer){window.clearTimeout(postLoadTimer);postLoadTimer=null;}',
  'if(currentDarkAdapt!=="off"&&transitionTimer){window.clearTimeout(transitionTimer);transitionTimer=null;}',
  'return;',
  '}',
  'if(!resizeListening){window.addEventListener("resize",scheduleAutoRecheck);resizeListening=true;}',
  'if(typeof MutationObserver!=="function")return;',
  'if(!styleObserver){',
  'styleObserver=new MutationObserver(function(mutations){',
  'if(isApplyingTheme)return;',
  'for(var mi=0;mi<mutations.length;mi++){',
  'var m=mutations[mi];',
  'if(m.type==="attributes"){if(m.attributeName==="data-vb-dark-adapt"||m.attributeName==="data-theme")continue;scheduleAutoRecheck();return;}',
  'if(m.type==="characterData"){if(isAuthorStyleTextNode(m.target)){scheduleAutoRecheck();return;}continue;}',
  'if(isOwnStyleNode(m.target))continue;',
  'var added=m.addedNodes||[];',
  'var removed=m.removedNodes||[];',
  'for(var ai=0;ai<added.length;ai++){if(!isOwnStyleNode(added[ai])){scheduleAutoRecheck();return;}}',
  'for(var ri=0;ri<removed.length;ri++){if(!isOwnStyleNode(removed[ri])){scheduleAutoRecheck();return;}}',
  '}',
  '});',
  '}',
  'try{',
  'if(document.head&&observedHead!==document.head){styleObserver.observe(document.head,{childList:true,subtree:true,characterData:true});observedHead=document.head;}',
  'if(document.body&&observedBody!==document.body){styleObserver.observe(document.body,{childList:true,subtree:true,characterData:true,attributes:true,attributeFilter:["style","class"]});observedBody=document.body;}',
  'if(root&&observedRoot!==root){styleObserver.observe(root,{attributes:true,attributeFilter:["style","class"]});observedRoot=root;}',
  '}catch(_){}',
  '}',
  'function reportAdaptState(force){',
  'if(!livePort)return;',
  'if(!force&&effectiveAdapt===lastReportedEffective&&autoDetected===lastReportedAuto)return;',
  'lastReportedEffective=effectiveAdapt;',
  'lastReportedAuto=autoDetected;',
  'livePort.postMessage({type:"vb-sandbox-adapt-state",effectiveAdapt:effectiveAdapt,autoDetected:autoDetected});',
  '}',
  'function writeAdaptStyles(baseEl,adaptEl,hasCanvasBg){',
  'var nextBase="";',
  'if(currentTheme==="dark"&&currentDarkAdapt!=="off"&&effectiveAdapt!=="invert"){',
  'nextBase=hasCanvasBg?BASE_DARK_COLOR_CSS:(BASE_DARK_COLOR_CSS+BASE_DARK_BG_CSS);',
  '}',
  'var nextAdapt=effectiveAdapt==="invert"?ADAPT_INVERT_CSS:"";',
  'if(root){',
  'if(effectiveAdapt==="invert"){if(root.dataset.vbDarkAdapt!=="invert")root.dataset.vbDarkAdapt="invert";}',
  'else if(root.hasAttribute("data-vb-dark-adapt")){root.removeAttribute("data-vb-dark-adapt");}',
  '}',
  'if(baseEl&&baseEl.textContent!==nextBase){baseEl.textContent=nextBase;}',
  'if(adaptEl&&adaptEl.textContent!==nextAdapt){adaptEl.textContent=nextAdapt;}',
  '}',
  'function syncNonAutoState(){',
  'if(isApplyingTheme||currentTheme!=="dark"||!document.body)return;',
  'if(currentDarkAdapt!=="off"&&currentDarkAdapt!=="base")return;',
  'isApplyingTheme=true;',
  'try{',
  'var baseEl=ensureStyleEl(BASE_STYLE_ID,true);',
  'var adaptEl=ensureStyleEl(ADAPT_STYLE_ID,false);',
  'var preSampleWaitMs=Math.max(getBgTransitionWaitMs(root),getBgTransitionWaitMs(document.body));',
  'var bgState=sampleBgState(baseEl,adaptEl);',
  'var waitMs=Math.max(preSampleWaitMs,bgState&&bgState.waitMs?bgState.waitMs:0);',
  'if(currentDarkAdapt==="off"){',
  'var hasDark=hasExplicitDarkStyles();',
  'if(waitMs>0){scheduleTransitionRecheck(waitMs);return;}',
  'var nextScheme=!hasDark&&bgState&&bgState.tone==="light"?"light":"dark";',
  'if(root&&root.style.colorScheme!==nextScheme)root.style.colorScheme=nextScheme;',
  '}else{',
  'writeAdaptStyles(baseEl,adaptEl,!!(bgState&&bgState.hasCanvasBg));',
  '}',
  '}finally{if(styleObserver&&typeof styleObserver.takeRecords==="function"){styleObserver.takeRecords();}isApplyingTheme=false;}',
  '}',
  'function recheckAutoAdapt(){',
  'if(isApplyingTheme||currentTheme!=="dark"||currentDarkAdapt!=="auto")return;',
  'isApplyingTheme=true;',
  'try{',
  'var baseEl=ensureStyleEl(BASE_STYLE_ID,true);',
  'var adaptEl=ensureStyleEl(ADAPT_STYLE_ID,false);',
  'var preSampleWaitMs=Math.max(getBgTransitionWaitMs(root),getBgTransitionWaitMs(document.body));',
  'var bgState=sampleBgState(baseEl,adaptEl);',
  'var waitMs=Math.max(preSampleWaitMs,bgState&&bgState.waitMs?bgState.waitMs:0);',
  'if(waitMs>0){scheduleTransitionRecheck(waitMs);return;}',
  'var hasDark=hasExplicitDarkStyles();',
  'var shouldInvert=!hasDark&&!!(bgState&&bgState.tone==="light");',
  'autoDetected=shouldInvert;',
  'effectiveAdapt=shouldInvert?"invert":"base";',
  'writeAdaptStyles(baseEl,adaptEl,!!(bgState&&bgState.hasCanvasBg));',
  'syncStyleObserver();',
  'reportAdaptState(false);',
  '}finally{if(styleObserver&&typeof styleObserver.takeRecords==="function"){styleObserver.takeRecords();}isApplyingTheme=false;}',
  '}',
  'function applyTheme(next,nextAdapt,nextTokens){',
  'if(isApplyingTheme)return;',
  'isApplyingTheme=true;',
  'try{',
  'currentTheme=next==="dark"?"dark":"light";',
  'if(nextAdapt!==undefined){currentDarkAdapt=normalizeAdapt(nextAdapt);}',
  'if(nextTokens!==undefined){currentTokens=nextTokens&&typeof nextTokens==="object"?nextTokens:null;}',
  'if(root){',
  'if(root.dataset.theme!==currentTheme)root.dataset.theme=currentTheme;',
  'if(root.style.colorScheme!==currentTheme)root.style.colorScheme=currentTheme;',
  '}',
  'applyTokenVars(currentTheme,currentTokens);',
  'var baseEl=ensureStyleEl(BASE_STYLE_ID,true);',
  'var adaptEl=ensureStyleEl(ADAPT_STYLE_ID,false);',
  'var hasDark=false;',
  'var bgState=null;',
  'var shouldInvert=false;',
  'var detected=false;',
  'if(currentTheme==="dark"){',
  'if(currentDarkAdapt==="invert"){',
  'shouldInvert=true;',
  '}else if(currentDarkAdapt==="auto"){',
  'var preAutoWaitMs=Math.max(getBgTransitionWaitMs(root),getBgTransitionWaitMs(document.body));',
  'bgState=sampleBgState(baseEl,adaptEl);',
  'var waitMs=Math.max(preAutoWaitMs,bgState&&bgState.waitMs?bgState.waitMs:0);',
  'if(waitMs>0){',
  'scheduleTransitionRecheck(waitMs);',
  'shouldInvert=false;',
  '}else{',
  'hasDark=hasExplicitDarkStyles();',
  'shouldInvert=!hasDark&&!!(bgState&&bgState.tone==="light");',
  'detected=shouldInvert;',
  '}',
  '}else{',
  'var preOffWaitMs=currentDarkAdapt==="off"?Math.max(getBgTransitionWaitMs(root),getBgTransitionWaitMs(document.body)):0;',
  'bgState=sampleBgState(baseEl,adaptEl);',
  'if(currentDarkAdapt==="off"){',
  'hasDark=hasExplicitDarkStyles();',
  'var offWaitMs=Math.max(preOffWaitMs,bgState&&bgState.waitMs?bgState.waitMs:0);',
  'if(offWaitMs>0){scheduleTransitionRecheck(offWaitMs);}',
  '}',
  '}',
  '}',
  'autoDetected=detected;',
  'if(currentTheme!=="dark"||currentDarkAdapt==="off"){effectiveAdapt="off";}',
  'else if(shouldInvert){effectiveAdapt="invert";}',
  'else{effectiveAdapt="base";}',
  'var desiredScheme=currentTheme;',
  'if(currentTheme==="dark"&&currentDarkAdapt==="off"&&!hasDark&&bgState&&bgState.tone==="light"){',
  'desiredScheme="light";',
  '}',
  'if(root&&root.style.colorScheme!==desiredScheme){root.style.colorScheme=desiredScheme;}',
  'writeAdaptStyles(baseEl,adaptEl,!!(bgState&&bgState.hasCanvasBg));',
  'syncStyleObserver();',
  'reportAdaptState(false);',
  '}finally{if(styleObserver&&typeof styleObserver.takeRecords==="function"){styleObserver.takeRecords();}isApplyingTheme=false;}',
  '}',
  'applyTheme(currentTheme,currentDarkAdapt,currentTokens);',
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
  'var hasAdapt=Object.prototype.hasOwnProperty.call(msg,"darkAdapt");',
  'var hasTokens=Object.prototype.hasOwnProperty.call(msg,"tokens");',
  'applyTheme(msg.theme,hasAdapt?msg.darkAdapt:undefined,hasTokens?msg.tokens:undefined);',
  'scheduleHeight();',
  'return;',
  '}',
  'if(msg.type==="vb-sandbox-measure"){',
  'lastSentHeight=0;',
  'scheduleHeight();',
  '}',
  '};',
  'reportHeight();',
  'reportAdaptState(true);',
  'flushBufferedErrors();',
  '}',
  'window.addEventListener("message",onLiveInit);',
  'if(typeof ResizeObserver==="function"&&root){',
  'try{new ResizeObserver(scheduleHeight).observe(root);}catch(_){}',
  '}',
  'window.addEventListener("DOMContentLoaded",function(){',
  'if(currentDarkAdapt==="auto"){recheckAutoAdapt();}else{syncNonAutoState();}',
  'syncStyleObserver();',
  'if(document.body&&typeof ResizeObserver==="function"){',
  'try{new ResizeObserver(scheduleHeight).observe(document.body);}catch(_){}',
  '}',
  'scheduleHeight();',
  '});',
  'window.addEventListener("load",function(){',
  'if(currentDarkAdapt==="auto"){recheckAutoAdapt();}else{syncNonAutoState();}',
  'syncStyleObserver();',
  'scheduleHeight();',
  'if(postLoadTimer){window.clearTimeout(postLoadTimer);}',
  'postLoadTimer=window.setTimeout(function(){postLoadTimer=null;if(currentTheme==="dark"&&currentDarkAdapt==="auto"){recheckAutoAdapt();}},200);',
  '});',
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
  options?: {
    darkAdapt?: SandboxDarkAdaptMode;
    tokens?: SandboxThemeTokens;
  },
): string {
  const safeTheme = escapeInlineJson(normalizeSandboxTheme(theme));
  const safeToken = escapeInlineJson(token);
  const safeReport = reportErrors ? 'true' : 'false';
  const safeDarkAdapt = escapeInlineJson(normalizeSandboxDarkAdapt(options?.darkAdapt));
  const safeTokens = escapeInlineJson(options?.tokens ?? null);
  const preludeMarkup =
    '<meta name="referrer" content="no-referrer">' +
    `<script>(function(){var INITIAL_THEME=${safeTheme};var SANDBOX_TOKEN=${safeToken};var REPORT_ERRORS=${safeReport};var INITIAL_DARK_ADAPT=${safeDarkAdapt};var INITIAL_TOKENS=${safeTokens};${SANDBOX_PRELUDE_BODY}})();</script>`;
  return insertPreludeMarkup(rawHtml, preludeMarkup);
}

function createHtmlSandboxRunnerDocument(): string {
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
    'var darkAdapt=payload.darkAdapt==="auto"||payload.darkAdapt==="base"||payload.darkAdapt==="invert"||payload.darkAdapt==="off"?payload.darkAdapt:"auto";',
    'var tokens=payload.tokens&&typeof payload.tokens==="object"?payload.tokens:null;',
    'port.onmessage=null;',
    'try{port.close();}catch(_){}',
    'var prelude="<meta name=\\"referrer\\" content=\\"no-referrer\\"><script>(function(){var INITIAL_THEME="+escapeJson(payload.theme)+";var SANDBOX_TOKEN="+escapeJson(payload.token)+";var REPORT_ERRORS="+(reportErrors?"true":"false")+";var INITIAL_DARK_ADAPT="+escapeJson(darkAdapt)+";var INITIAL_TOKENS="+escapeJson(tokens)+";"+RUNTIME_BODY+"})();<\\/script>";',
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

const HTML_SANDBOX_RUNNER_DOCUMENT = createHtmlSandboxRunnerDocument();
export const HTML_SANDBOX_RUNNER_VERSION = sha256ShortHex(
  `${HTML_SANDBOX_RUNNER_CSP}\0${HTML_SANDBOX_RUNNER_DOCUMENT}`,
);
export const HTML_SANDBOX_RUNNER_URL = `${HTML_SANDBOX_RUNNER_PATH}?v=${HTML_SANDBOX_RUNNER_VERSION}`;

/**
 * Builds the stateless bootstrap document served at /sandbox/html-runner.
 * Top-level visits remain empty; framed embeds must complete a MessageChannel
 * handshake with window.parent before any HTML is written into the document.
 */
export function buildHtmlSandboxRunnerDocument(): string {
  return HTML_SANDBOX_RUNNER_DOCUMENT;
}

const HTML_SANDBOX_HOST_SCRIPT = [
  '(function(){',
  'if(window.self===window.top)return;',
  'var selfOrigin=window.location.origin;',
  `var RUNNER_PATH=${escapeInlineJson(HTML_SANDBOX_RUNNER_PATH)};`,
  `var RUNNER_URL=${escapeInlineJson(HTML_SANDBOX_RUNNER_URL)};`,
  'var initialMeta=document.createElement("meta");',
  'initialMeta.httpEquiv="Content-Security-Policy";',
  // Keep frame-src path-only because CSP3 ignores query strings during path matching.
  'initialMeta.content="frame-src "+selfOrigin+RUNNER_PATH;',
  'document.head.appendChild(initialMeta);',
  'var inner=document.createElement("iframe");',
  'inner.setAttribute("sandbox","allow-scripts");',
  'inner.setAttribute("referrerpolicy","no-referrer");',
  'inner.setAttribute("style","display:block;width:100%;height:100%;border:0;margin:0;padding:0;background:transparent;");',
  'inner.src=RUNNER_URL;',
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

export const HTML_SANDBOX_HOST_SCRIPT_HASH = `sha256-${bytesToBase64(
  sha256Digest(HTML_SANDBOX_HOST_SCRIPT),
)}`;

const HTML_SANDBOX_HOST_CSP = [
  "default-src 'none'",
  `script-src '${HTML_SANDBOX_HOST_SCRIPT_HASH}'`,
  "style-src 'unsafe-inline'",
  "frame-src 'self'",
  "connect-src 'none'",
  "form-action 'none'",
  "object-src 'none'",
  "base-uri 'none'",
  "frame-ancestors 'self'",
].join('; ');

const HTML_SANDBOX_HOST_DOCUMENT = [
  '<!doctype html>',
  '<html>',
  '<head>',
  '<meta charset="utf-8">',
  '<meta name="referrer" content="no-referrer">',
  '<meta name="robots" content="noindex, nofollow">',
  '<style>html,body{margin:0;padding:0;width:100%;height:100%;overflow:hidden;background:transparent;}</style>',
  '</head>',
  '<body>',
  `<script>${HTML_SANDBOX_HOST_SCRIPT}</script>`,
  '</body>',
  '</html>',
].join('');

// Hash includes both CSP and document body so any policy or script change rotates the immutable URL.
export const HTML_SANDBOX_HOST_VERSION = sha256ShortHex(
  `${HTML_SANDBOX_HOST_CSP}\0${HTML_SANDBOX_HOST_DOCUMENT}`,
);
export const HTML_SANDBOX_HOST_URL = `${HTML_SANDBOX_HOST_PATH}?v=${HTML_SANDBOX_HOST_VERSION}`;

export const buildHtmlSandboxHostContentSecurityPolicy = () => HTML_SANDBOX_HOST_CSP;

/**
 * Builds the deterministic trusted host frame served at /sandbox/html-host.
 * It locks subframe navigation down to /sandbox/html-runner before mounting the
 * inner opaque sandbox iframe, then tightens frame-src to 'none' on boot.
 */
export function buildHtmlSandboxHostDocument(): string {
  return HTML_SANDBOX_HOST_DOCUMENT;
}

export function buildHtmlSandboxCacheControl(
  requestUrl: string | URL | { href: string } | null | undefined,
  expectedVersion: string,
): string {
  if (!requestUrl || !expectedVersion) {
    return HTML_SANDBOX_NO_STORE_CACHE_CONTROL;
  }
  try {
    const raw = typeof requestUrl === 'string' ? requestUrl : requestUrl.href;
    const parsed = new URL(raw, 'http://localhost');
    const versions = parsed.searchParams.getAll('v');
    const keys = Array.from(parsed.searchParams.keys());
    if (keys.length === 1 && versions.length === 1 && versions[0] === expectedVersion) {
      return HTML_SANDBOX_IMMUTABLE_CACHE_CONTROL;
    }
  } catch {
    return HTML_SANDBOX_NO_STORE_CACHE_CONTROL;
  }
  return HTML_SANDBOX_NO_STORE_CACHE_CONTROL;
}
