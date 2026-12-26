import { createServer as createHttpServer } from "node:http";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const runnerDir = path.dirname(fileURLToPath(import.meta.url));
const websiteRoot = path.resolve(runnerDir, "../..");
const mode = process.argv[2];

const requireFromWebsite = createRequire(path.join(websiteRoot, "package.json"));
const vitestPackagePath = requireFromWebsite.resolve("vitest/package.json");
// Vite and jsdom are provided through Vitest rather than direct website dependencies.
const requireFromVitest = createRequire(vitestPackagePath);
const { createServer } = requireFromVitest("vite");

const runtimeStubs = {
  Layout: `import React from "react"; export default function Layout({ children }) { return React.createElement("main", { "data-testid": "mock-layout" }, children); }`,
  AuthorCard: `import React from "react"; export default function AuthorCard() { return React.createElement("aside", { "data-testid": "mock-author-card" }); }`,
  Link: `import React from "react"; export default function Link({ href, children, ...rest }) { return React.createElement("a", { href, ...rest }, children); }`,
};

const cssStubId = "\0series-timezone-css-module";

const testStubsPlugin = {
  name: "series-timezone-test-stubs",
  enforce: "pre",
  resolveId(source, importer) {
    if (!importer) return null;
    if (source.endsWith(".css")) return cssStubId;
    for (const name of Object.keys(runtimeStubs)) {
      if (source === `../components/${name}`) return `\0series-timezone-stub-${name}`;
    }
    return null;
  },
  load(id) {
    if (id === cssStubId) {
      return `export default new Proxy({}, { get: (_target, property) => (typeof property === "string" ? property : "") });`;
    }
    if (id.startsWith("\0series-timezone-stub-")) {
      return runtimeStubs[id.slice("\0series-timezone-stub-".length)];
    }
    return null;
  },
};

function readStdin() {
  return new Promise((resolve, reject) => {
    let data = "";
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (chunk) => {
      data += chunk;
    });
    process.stdin.on("end", () => resolve(data));
    process.stdin.on("error", reject);
  });
}

function buildPayload() {
  return {
    layoutProps: {
      articleWidthMode: "standard",
      menus: [],
      siteName: "VanBlog",
      openArticleLinksInNewWindow: "false",
    },
    series: {
      id: 10,
      slug: "cross-timezone-series",
      title: "Cross Timezone",
      description: "Timezone hydration coverage",
      coverImage: null,
      sortOrder: 0,
      publishedCount: 1,
      createdAt: "2026-12-01T00:00:00.000Z",
      updatedAt: "2026-12-10T00:00:00.000Z",
    },
    chapter: {
      id: 201,
      title: "Timezone Chapter",
      pathname: "timezone-chapter",
      contentFormat: "markdown",
      tags: [],
      position: 1,
      createdAt: "2026-12-08T00:00:00.000Z",
      updatedAt: "2026-12-08T00:00:00.000Z",
    },
  };
}

async function loadRunner() {
  // Attach HMR to an unlistened server so middleware mode does not bind port 24678.
  const hmrServer = createHttpServer();
  const server = await createServer({
    root: websiteRoot,
    configFile: false,
    appType: "custom",
    logLevel: "error",
    server: { middlewareMode: true, hmr: { server: hmrServer } },
    plugins: [testStubsPlugin],
  });
  try {
    const listModule = await server.ssrLoadModule("/page-components/series.tsx");
    const detailModule = await server.ssrLoadModule("/page-components/series-detail.tsx");
    const React = requireFromWebsite("react");
    return { server, React, listPage: listModule.default, detailPage: detailModule.default };
  } catch (error) {
    await server.close();
    throw error;
  }
}

function buildElements(React, listPage, detailPage, data) {
  const { layoutProps, series, chapter } = data;
  return {
    listElement: React.createElement(listPage, {
      layoutProps,
      authorCardProps: {},
      items: [series],
    }),
    detailElement: React.createElement(detailPage, {
      layoutProps,
      authorCardProps: {},
      series,
      items: [chapter],
      total: 1,
      page: 1,
      pageSize: 30,
    }),
  };
}

async function runSsr() {
  const { server, React, listPage, detailPage } = await loadRunner();
  try {
    // renderToString keeps adjacent text separators needed for hydration.
    const { renderToString } = requireFromWebsite("react-dom/server");
    const data = buildPayload();
    const { listElement, detailElement } = buildElements(React, listPage, detailPage, data);
    return {
      offset: new Date(data.series.updatedAt).getTimezoneOffset(),
      listHtml: renderToString(listElement),
      detailHtml: renderToString(detailElement),
    };
  } finally {
    await server.close();
  }
}

function setupDom() {
  const { JSDOM } = requireFromVitest("jsdom");
  const dom = new JSDOM("<!doctype html><html><body></body></html>", { url: "http://localhost/" });
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  Object.defineProperty(globalThis, "navigator", {
    value: dom.window.navigator,
    configurable: true,
  });
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  return dom;
}

async function hydrateOne(React, hydrateRoot, element, html) {
  const container = document.createElement("div");
  container.innerHTML = html;
  document.body.appendChild(container);
  const errors = [];
  const consoleErrors = [];
  const originalConsoleError = console.error;
  console.error = (...args) => {
    consoleErrors.push(
      args
        .map((value) => (value instanceof Error ? value.message : String(value)))
        .join(" "),
    );
  };
  let root = null;
  try {
    await React.act(async () => {
      root = hydrateRoot(container, element, {
        onRecoverableError: (error) => {
          errors.push(error instanceof Error ? error.message : String(error));
        },
      });
    });
  } finally {
    console.error = originalConsoleError;
  }
  const text = container.textContent ?? "";
  const coverNode = container.querySelector("[data-palette]");
  const cover = coverNode
    ? {
        testId: coverNode.getAttribute("data-testid"),
        palette: coverNode.getAttribute("data-palette"),
        motif: coverNode.getAttribute("data-motif"),
        className: coverNode.getAttribute("class"),
      }
    : null;
  await React.act(async () => {
    root.unmount();
  });
  container.remove();
  return { errors, consoleErrors, text, cover };
}

async function runHydration() {
  const ssr = JSON.parse(await readStdin());
  const dom = setupDom();
  try {
    const { server, React, listPage, detailPage } = await loadRunner();
    try {
      const { hydrateRoot } = requireFromWebsite("react-dom/client");
      const data = buildPayload();
      const { listElement, detailElement } = buildElements(React, listPage, detailPage, data);
      const list = await hydrateOne(React, hydrateRoot, listElement, ssr.listHtml);
      const detail = await hydrateOne(React, hydrateRoot, detailElement, ssr.detailHtml);
      return {
        offset: new Date(data.series.updatedAt).getTimezoneOffset(),
        list,
        detail,
      };
    } finally {
      await server.close();
    }
  } finally {
    dom.window.close();
  }
}

try {
  let result;
  if (mode === "ssr") {
    result = await runSsr();
  } else if (mode === "hydrate") {
    result = await runHydration();
  } else {
    throw new Error(`Unsupported mode: ${String(mode)}`);
  }
  process.stdout.write(JSON.stringify(result));
} catch (error) {
  process.stderr.write(error instanceof Error ? (error.stack ?? error.message) : String(error));
  process.exitCode = 1;
}
