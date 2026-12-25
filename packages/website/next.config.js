/** @type {import('next').NextConfig} */
const withBundleAnalyzer = require("@next/bundle-analyzer")({
  enabled: process.env.ANALYZE === "true",
});
const os = require("os");
const isDev = process.env.NODE_ENV == "development";
const DEV_ASSET_DEPLOYMENT_ID = "dev-nocache-1";
const rewites =
  process.env.NODE_ENV == "development"
    ? {
        async rewrites() {
          return [
            {
              source: "/api/:path*",
              destination: "http://127.0.0.1:3000/api/:path*", // Proxy to Backend
            },
          ];
        },
      }
    : {};

const getAllowDomains = () => {
  const domainsInEnv = process.env.VAN_BLOG_ALLOW_DOMAINS || "";
  if (domainsInEnv && domainsInEnv != "") {
    return domainsInEnv
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean);
  } else {
    if (isDev) {
      return ["pic.mereith.com", "localhost", "127.0.0.1"];
    }
    return [];
  }
};

const toRemotePattern = (value) => {
  if (!value) {
    return null;
  }

  const trimmed = String(value).trim();
  if (!trimmed) {
    return null;
  }

  if (/^[a-zA-Z][a-zA-Z\d+\-.]*:\/\//.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      const protocol = parsed.protocol.replace(/:$/, "");
      if (!parsed.hostname || (protocol !== "http" && protocol !== "https")) {
        return null;
      }
      return {
        protocol,
        hostname: parsed.hostname,
        ...(parsed.port ? { port: parsed.port } : {}),
      };
    } catch (error) {
      return null;
    }
  }

  const hostWithPort = trimmed.split("/")[0];
  if (!hostWithPort) {
    return null;
  }

  const ipv6Match = hostWithPort.match(/^\[([^\]]+)\](?::(\d{1,5}))?$/);
  if (ipv6Match) {
    return {
      hostname: ipv6Match[1],
      ...(ipv6Match[2] ? { port: ipv6Match[2] } : {}),
    };
  }

  const colonIndex = hostWithPort.lastIndexOf(":");
  if (colonIndex !== -1) {
    const hostname = hostWithPort.slice(0, colonIndex);
    const port = hostWithPort.slice(colonIndex + 1);
    if (!hostname || !/^\d{1,5}$/.test(port)) {
      return null;
    }
    return { hostname, port };
  }

  return {
    hostname: hostWithPort,
  };
};

const getRemotePatterns = () => {
  const seen = new Set();
  const patterns = [];

  for (const domain of getAllowDomains()) {
    const pattern = toRemotePattern(domain);
    if (!pattern) {
      continue;
    }
    const key = `${pattern.protocol || ""}|${pattern.hostname}|${pattern.port || ""}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    patterns.push(pattern);
  }

  return patterns;
};

const normalizeOriginHost = (value) => {
  if (!value) {
    return null;
  }

  const trimmed = String(value).trim();
  if (!trimmed) {
    return null;
  }

  try {
    if (/^[a-zA-Z][a-zA-Z\d+\-.]*:\/\//.test(trimmed)) {
      return new URL(trimmed).hostname || null;
    }
  } catch (error) {
    return null;
  }

  return trimmed.split("/")[0].split(":")[0] || null;
};

const getAllowedDevOrigins = () => {
  const allowed = new Set(["127.0.0.1", "localhost"]);

  getAllowDomains().forEach((domain) => {
    const host = normalizeOriginHost(domain);
    if (host) {
      allowed.add(host);
    }
  });

  Object.values(os.networkInterfaces() || {}).forEach((entries) => {
    (entries || []).forEach((entry) => {
      if (entry && entry.family === "IPv4" && !entry.internal && entry.address) {
        allowed.add(entry.address);
      }
    });
  });

  return Array.from(allowed);
};

const getCdnUrl = () => {
  if (isDev) {
    return {};
  }
  const UrlInEnv = process.env.VAN_BLOG_CDN_URL || "";
  if (UrlInEnv && UrlInEnv != "") {
    return { assetPrefix: UrlInEnv };
  } else {
    return {};
  }
};
const withThemeVariantVary = (headers) => [
  ...headers,
  {
    key: "Vary",
    value: "x-vanblog-theme",
  },
];
module.exports = withBundleAnalyzer({
  reactStrictMode: true,
  generateEtags: true,
  output: "standalone",
  serverExternalPackages: ["sharp"],
  // Append ?dpl= to dev static assets so browsers bypass any previously cached immutable Turbopack chunk URLs.
  deploymentId: isDev && !process.env.NEXT_DEPLOYMENT_ID ? DEV_ASSET_DEPLOYMENT_ID : undefined,
  allowedDevOrigins: isDev ? getAllowedDevOrigins() : undefined,
  async redirects() {
    return [
      {
        source: "/page/:path*",
        destination: "/archive",
        permanent: true,
      },
      {
        source: "/category/:category/page/:path*",
        destination: "/category/:category",
        permanent: true,
      },
      {
        source: "/tag/:tag/page/:path*",
        destination: "/tag/:tag",
        permanent: true,
      },
    ];
  },
  async headers() {
    return [
      {
        source: "/post/:path*",
        headers: withThemeVariantVary([
          { key: "Cache-Control", value: "public, max-age=0, must-revalidate" },
          { key: "Cache-Tag", value: "html-public,html-post" },
          {
            key: "CDN-Cache-Control",
            value: "public, s-maxage=604800, stale-while-revalidate=86400",
          },
          {
            key: "Cloudflare-CDN-Cache-Control",
            value: "public, s-maxage=604800, stale-while-revalidate=86400",
          },
        ]),
      },
      {
        source: "/(about|link)",
        headers: withThemeVariantVary([
          { key: "Cache-Control", value: "public, max-age=0, must-revalidate" },
          { key: "Cache-Tag", value: "html-public,html-post" },
          {
            key: "CDN-Cache-Control",
            value: "public, s-maxage=604800, stale-while-revalidate=86400",
          },
          {
            key: "Cloudflare-CDN-Cache-Control",
            value: "public, s-maxage=604800, stale-while-revalidate=86400",
          },
        ]),
      },
      {
        source: "/c/:path*",
        headers: withThemeVariantVary([
          { key: "Cache-Control", value: "public, max-age=0, must-revalidate" },
          { key: "Cache-Tag", value: "html-public,html-post" },
          {
            key: "CDN-Cache-Control",
            value: "public, s-maxage=604800, stale-while-revalidate=86400",
          },
          {
            key: "Cloudflare-CDN-Cache-Control",
            value: "public, s-maxage=604800, stale-while-revalidate=86400",
          },
        ]),
      },
      {
        source: "/(moment|nav)",
        headers: withThemeVariantVary([
          { key: "Cache-Control", value: "public, max-age=0, must-revalidate" },
          { key: "Cache-Tag", value: "html-public,html-dynamic" },
          {
            key: "CDN-Cache-Control",
            value: "public, s-maxage=300, stale-while-revalidate=600",
          },
          {
            key: "Cloudflare-CDN-Cache-Control",
            value: "public, s-maxage=300, stale-while-revalidate=600",
          },
        ]),
      },
      {
        source: "/",
        headers: withThemeVariantVary([
          { key: "Cache-Control", value: "public, max-age=0, must-revalidate" },
          { key: "Cache-Tag", value: "html-public,html-listing,home" },
          {
            key: "CDN-Cache-Control",
            value: "public, s-maxage=3600, stale-while-revalidate=86400",
          },
          {
            key: "Cloudflare-CDN-Cache-Control",
            value: "public, s-maxage=3600, stale-while-revalidate=86400",
          },
        ]),
      },
      {
        source: "/archive/:year/:month",
        headers: withThemeVariantVary([
          { key: "Cache-Control", value: "public, max-age=0, must-revalidate" },
          { key: "Cache-Tag", value: "html-public,html-post,archive-month" },
          {
            key: "CDN-Cache-Control",
            value: "public, s-maxage=604800, stale-while-revalidate=86400",
          },
          {
            key: "Cloudflare-CDN-Cache-Control",
            value: "public, s-maxage=604800, stale-while-revalidate=86400",
          },
        ]),
      },
      {
        source: "/archive",
        headers: withThemeVariantVary([
          { key: "Cache-Control", value: "public, max-age=0, must-revalidate" },
          { key: "Cache-Tag", value: "html-public,html-listing,archive" },
          {
            key: "CDN-Cache-Control",
            value: "public, s-maxage=3600, stale-while-revalidate=86400",
          },
          {
            key: "Cloudflare-CDN-Cache-Control",
            value: "public, s-maxage=3600, stale-while-revalidate=86400",
          },
        ]),
      },
      {
        source: "/archive/:path*",
        headers: withThemeVariantVary([
          { key: "Cache-Control", value: "public, max-age=0, must-revalidate" },
          { key: "Cache-Tag", value: "html-public,html-listing,archive" },
          {
            key: "CDN-Cache-Control",
            value: "public, s-maxage=3600, stale-while-revalidate=86400",
          },
          {
            key: "Cloudflare-CDN-Cache-Control",
            value: "public, s-maxage=3600, stale-while-revalidate=86400",
          },
        ]),
      },
      {
        source: "/category/:path*",
        headers: withThemeVariantVary([
          { key: "Cache-Control", value: "public, max-age=0, must-revalidate" },
          { key: "Cache-Tag", value: "html-public,html-listing" },
          {
            key: "CDN-Cache-Control",
            value: "public, s-maxage=3600, stale-while-revalidate=86400",
          },
          {
            key: "Cloudflare-CDN-Cache-Control",
            value: "public, s-maxage=3600, stale-while-revalidate=86400",
          },
        ]),
      },
      {
        source: "/category/:category/archive/:year/:month",
        headers: withThemeVariantVary([
          { key: "Cache-Control", value: "public, max-age=0, must-revalidate" },
          { key: "Cache-Tag", value: "html-public,html-post,archive-month" },
          {
            key: "CDN-Cache-Control",
            value: "public, s-maxage=604800, stale-while-revalidate=86400",
          },
          {
            key: "Cloudflare-CDN-Cache-Control",
            value: "public, s-maxage=604800, stale-while-revalidate=86400",
          },
        ]),
      },
      {
        source: "/tag/:path*",
        headers: withThemeVariantVary([
          { key: "Cache-Control", value: "public, max-age=0, must-revalidate" },
          { key: "Cache-Tag", value: "html-public,html-listing" },
          {
            key: "CDN-Cache-Control",
            value: "public, s-maxage=3600, stale-while-revalidate=86400",
          },
          {
            key: "Cloudflare-CDN-Cache-Control",
            value: "public, s-maxage=3600, stale-while-revalidate=86400",
          },
        ]),
      },
      {
        source: "/tag/:tag/archive/:year/:month",
        headers: withThemeVariantVary([
          { key: "Cache-Control", value: "public, max-age=0, must-revalidate" },
          { key: "Cache-Tag", value: "html-public,html-post,archive-month" },
          {
            key: "CDN-Cache-Control",
            value: "public, s-maxage=604800, stale-while-revalidate=86400",
          },
          {
            key: "Cloudflare-CDN-Cache-Control",
            value: "public, s-maxage=604800, stale-while-revalidate=86400",
          },
        ]),
      },
      {
        source: "/timeline",
        headers: withThemeVariantVary([
          { key: "Cache-Control", value: "public, max-age=0, must-revalidate" },
          { key: "Cache-Tag", value: "html-public,html-listing" },
          {
            key: "CDN-Cache-Control",
            value: "public, s-maxage=3600, stale-while-revalidate=86400",
          },
          {
            key: "Cloudflare-CDN-Cache-Control",
            value: "public, s-maxage=3600, stale-while-revalidate=86400",
          },
        ]),
      },
      {
        source: "/works",
        headers: withThemeVariantVary([
          { key: "Cache-Control", value: "public, max-age=0, must-revalidate" },
          { key: "Cache-Tag", value: "html-public,html-listing,html-works" },
          {
            key: "CDN-Cache-Control",
            value: "public, s-maxage=3600, stale-while-revalidate=86400",
          },
          {
            key: "Cloudflare-CDN-Cache-Control",
            value: "public, s-maxage=3600, stale-while-revalidate=86400",
          },
        ]),
      },
      {
        source: "/series",
        headers: withThemeVariantVary([
          { key: "Cache-Control", value: "public, max-age=0, must-revalidate" },
          { key: "Cache-Tag", value: "html-public,html-listing,html-series" },
          {
            key: "CDN-Cache-Control",
            value: "public, s-maxage=3600, stale-while-revalidate=86400",
          },
          {
            key: "Cloudflare-CDN-Cache-Control",
            value: "public, s-maxage=3600, stale-while-revalidate=86400",
          },
        ]),
      },
      {
        source: "/series/:path*",
        headers: withThemeVariantVary([
          { key: "Cache-Control", value: "public, max-age=0, must-revalidate" },
          { key: "Cache-Tag", value: "html-public,html-listing,html-series" },
          {
            key: "CDN-Cache-Control",
            value: "public, s-maxage=3600, stale-while-revalidate=86400",
          },
          {
            key: "Cloudflare-CDN-Cache-Control",
            value: "public, s-maxage=3600, stale-while-revalidate=86400",
          },
        ]),
      },
      {
        source: "/_next/static/:path*",
        headers: [
          {
            key: "Cache-Control",
            value: isDev ? "no-store, must-revalidate" : "public, max-age=31536000, immutable",
          },
        ],
      },
      {
        // 内置预设字体：woff2 分片文件名带内容哈希、preset-fonts.css 由 ?v= 版本号刷新，
        // 均可长期 immutable 缓存，做到"下载一次、翻页不再请求"。
        source: "/fonts/:path*",
        headers: [
          {
            key: "Cache-Control",
            value: "public, max-age=31536000, immutable",
          },
        ],
      },
      {
        source:
          "/:path(background.svg|favicon.ico|logo.svg|markdown.css|more.png|robot.txt|robots.txt|yly_tools_logo.png)",
        headers: [
          {
            key: "Cache-Control",
            value: "public, max-age=0, must-revalidate",
          },
          {
            key: "CDN-Cache-Control",
            value: "public, s-maxage=86400, stale-while-revalidate=86400",
          },
          {
            key: "Cloudflare-CDN-Cache-Control",
            value: "public, s-maxage=86400, stale-while-revalidate=86400",
          },
        ],
      },
    ];
  },
  images: {
    remotePatterns: getRemotePatterns(),
  },
  ...getCdnUrl(),
  ...rewites,
});
