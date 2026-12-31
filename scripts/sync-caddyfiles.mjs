#!/usr/bin/env node

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const defaultRepoRoot = path.resolve(scriptDir, '..');

const CSP_POLICY =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https:; img-src 'self' data: blob: https:; font-src 'self' data: https:; connect-src 'self' https: wss:; media-src 'self' blob: https:; worker-src 'self' blob:; frame-src 'self' https:; object-src 'none'; base-uri 'self'; frame-ancestors 'self'; form-action 'self'";

const HEALTH_BYPASS_REGEX =
  '(?i)^/+api(?:/+|%2f|%5c)(?:(?:\\.|[^/?#]+(?:/+|%2f|%5c)\\.\\.)(?:/+|%2f|%5c))*(?:health|%68ealth)(?:(?:/+|%2f|%5c)|$)';
const CADDY_ASK_REGEX = '(?i)^/+api/+admin/+caddy/+ask(?:/|$)';
const CADDY_ASK_BYPASS_REGEX =
  '(?i)^/+api(?:/+|%2f|%5c)(?:(?:\\.|[^/?#]+(?:/+|%2f|%5c)\\.\\.)(?:/+|%2f|%5c))*admin(?:/+|%2f|%5c)(?:(?:\\.|[^/?#]+(?:/+|%2f|%5c)\\.\\.)(?:/+|%2f|%5c))*caddy(?:/+|%2f|%5c)(?:(?:\\.|[^/?#]+(?:/+|%2f|%5c)\\.\\.)(?:/+|%2f|%5c))*ask(?:(?:/+|%2f|%5c)|$)';

export const CADDYFILE_TARGETS = [
  {
    id: 'split-http',
    relPath: 'docker/caddy/Caddyfile',
    adminListen: '0.0.0.0:2019',
    serverUpstream: 'server:3000',
    websiteUpstream: 'website:3001',
    adminUpstream: 'admin:3002',
    https: false,
    useSnippet: true,
    healthcheckProbeHint: 'wget http://.../',
  },
  {
    id: 'split-https',
    relPath: 'docker/caddy/Caddyfile.https',
    adminListen: '0.0.0.0:2019',
    serverUpstream: 'server:3000',
    websiteUpstream: 'website:3001',
    adminUpstream: 'admin:3002',
    https: true,
    useSnippet: true,
    healthcheckProbeHint: 'wget probe',
  },
  {
    id: 'all-in-one',
    relPath: 'docker/all-in-one/Caddyfile',
    adminListen: '127.0.0.1:2019',
    serverUpstream: '127.0.0.1:3000',
    websiteUpstream: '127.0.0.1:3001',
    adminUpstream: '127.0.0.1:3002',
    https: false,
    useSnippet: false,
    healthcheckProbeHint: 'wget http://127.0.0.1/',
  },
];

function renderSiteBody(target) {
  const tlsBlock = target.https
    ? `  tls {
    on_demand
  }
`
    : '';

  return `  encode zstd gzip
  header {
    -Server
    X-Content-Type-Options "nosniff"
    X-Frame-Options "SAMEORIGIN"
    Referrer-Policy "strict-origin-when-cross-origin"
    Permissions-Policy "camera=(), microphone=(), geolocation=()"
    ?Content-Security-Policy "${CSP_POLICY}"
  }
  log {
    output file /var/log/vanblog-access.log {
      roll_size 5MiB
      roll_keep 3
    }
    # Never write credentials to the access log. Caddy already redacts
    # Authorization and Cookie; the admin API uses custom headers instead.
    format filter {
      wrap json
      fields {
        request>headers>Token delete
        request>headers>X-Debug-Super-Token delete
        request>headers>X-Vanblog-Isr-Token delete
        request>headers>X-Vanblog-Control-Token delete
        request>headers>X-Vanblog-Internal-Token delete
        request>uri query {
          delete token
        }
      }
    }
  }
  # Skip internal healthcheck (${target.healthcheckProbeHint}) access logs so periodic probes do not fill disk.
  # Matches only path=/ with Wget UA; real browser traffic is unaffected.
  @vanblog_healthcheck {
    path /
    header User-Agent Wget*
  }
  log_skip @vanblog_healthcheck
${tlsBlock}
  handle /favicon* {
    uri replace /favicon /static/img/favicon
    reverse_proxy ${target.serverUpstream} {
      import strip_internal_headers
    }
  }
  handle /static/* {
    reverse_proxy ${target.serverUpstream} {
      import strip_internal_headers
    }
  }
  handle /c/* {
    reverse_proxy ${target.serverUpstream} {
      import strip_internal_headers
    }
  }
  handle /custom/* {
    reverse_proxy ${target.serverUpstream} {
      import strip_internal_headers
    }
  }
  handle /feed.json {
    uri replace /feed.json /rss/feed.json
    reverse_proxy ${target.serverUpstream} {
      import strip_internal_headers
    }
  }
  handle /feed.xml {
    uri replace /feed.xml /rss/feed.xml
    reverse_proxy ${target.serverUpstream} {
      import strip_internal_headers
    }
  }
  handle /sitemap.xml {
    uri replace /sitemap.xml /sitemap/sitemap.xml
    reverse_proxy ${target.serverUpstream} {
      import strip_internal_headers
    }
  }
  handle /atom.xml {
    uri replace /atom.xml /rss/atom.xml
    reverse_proxy ${target.serverUpstream} {
      import strip_internal_headers
    }
  }
  handle /rss/* {
    reverse_proxy ${target.serverUpstream} {
      import strip_internal_headers
    }
  }
  handle /swagger* {
    respond "Not Found" 404
  }
  handle /api/* {
    @health path_regexp health ${HEALTH_BYPASS_REGEX}
    respond @health "Not Found" 404
    @caddyAsk path_regexp caddyAsk ${CADDY_ASK_REGEX}
    respond @caddyAsk "Not Found" 404
    @caddyAskBypass path_regexp caddyAskBypass ${CADDY_ASK_BYPASS_REGEX}
    respond @caddyAskBypass "Not Found" 404
    reverse_proxy ${target.serverUpstream} {
      import strip_internal_headers
    }
  }
  @adminNoSlash path /admin
  redir @adminNoSlash /admin/ 308
  @adminAssets path_regexp adminAssets ^/admin/.*\\.[^/]+$
  handle @adminAssets {
    reverse_proxy ${target.adminUpstream} {
      import strip_internal_headers
    }
  }
  handle /admin* {
    rewrite * /admin/
    reverse_proxy ${target.adminUpstream} {
      import strip_internal_headers
    }
  }
  reverse_proxy ${target.websiteUpstream} {
    import strip_internal_headers
  }`;
}

export function renderCaddyfile(target) {
  const httpsGlobal = target.https
    ? `  auto_https disable_redirects
  on_demand_tls {
    ask http://${target.serverUpstream}/api/admin/caddy/ask
  }
`
    : '';

  const header = `{
${httpsGlobal}  admin ${target.adminListen}
  email {$EMAIL}
  log {
    output file /var/log/caddy.log {
      roll_size 5MiB
      roll_keep 3
    }
  }
}

(strip_internal_headers) {
  header_up -X-Vanblog-Internal-Token
  header_up -X-Vanblog-Isr-Token
  header_up -X-Debug-Super-Token
  header_up -X-Vanblog-Control-Token
}
`;

  const body = renderSiteBody(target);

  if (target.useSnippet) {
    const sites = target.https
      ? `http:// {
  import van
}

https:// {
  import van
}
`
      : `http:// {
  import van
}
`;
    return `${header}
(van) {
${body}
}

${sites}`;
  }

  return `${header}
http:// {
${body}
}
`;
}

export function verifyCaddyfiles(repoRoot = defaultRepoRoot) {
  const drifted = [];
  for (const target of CADDYFILE_TARGETS) {
    const absPath = path.join(repoRoot, target.relPath);
    const expected = renderCaddyfile(target);
    const actual = fs.existsSync(absPath) ? fs.readFileSync(absPath, 'utf8') : null;
    if (actual !== expected) {
      drifted.push(target.relPath);
    }
  }
  return drifted;
}

export function syncCaddyfiles(repoRoot = defaultRepoRoot) {
  const updated = [];
  for (const target of CADDYFILE_TARGETS) {
    const absPath = path.join(repoRoot, target.relPath);
    const expected = renderCaddyfile(target);
    const actual = fs.existsSync(absPath) ? fs.readFileSync(absPath, 'utf8') : null;
    if (actual !== expected) {
      fs.writeFileSync(absPath, expected, 'utf8');
      updated.push(target.relPath);
    }
  }
  return updated;
}

const resolveRealPath = (targetPath) => {
  try {
    return fs.realpathSync(targetPath);
  } catch {
    return path.resolve(targetPath);
  }
};

const isDirectEntry =
  Boolean(process.argv[1]) &&
  resolveRealPath(process.argv[1]) === resolveRealPath(fileURLToPath(import.meta.url));

if (isDirectEntry) {
  const mode = process.argv.includes('--write') ? 'write' : 'check';
  if (mode === 'write') {
    const updated = syncCaddyfiles();
    console.log(
      updated.length > 0
        ? `[sync-caddyfiles] updated: ${updated.join(', ')}`
        : '[sync-caddyfiles] all Caddyfiles are already up to date',
    );
  } else {
    const drifted = verifyCaddyfiles();
    if (drifted.length > 0) {
      console.error(
        `[sync-caddyfiles] drift detected in: ${drifted.join(', ')}. Run "pnpm caddy:sync" to regenerate.`,
      );
      process.exit(1);
    }
    console.log('[sync-caddyfiles] all production Caddyfiles match canonical template');
  }
}
