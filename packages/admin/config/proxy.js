/**
 * 在生产环境 代理是无法生效的，所以这里没有生产环境的配置
 * -------------------------------
 * The agent cannot take effect in the production environment
 * so there is no configuration of the production environment
 * For details, please see
 * https://pro.ant.design/docs/deploy
 */
export default {
  dev: {
    // localhost:8000/api/** -> https://preview.pro.ant.design/api/**
    '/api/': {
      // 要代理的地址
      target: 'http://localhost:3000',
      // 配置了这个可以从 http 代理到 https
      // 依赖 origin 的功能可能需要这个，比如 cookie
      changeOrigin: true,
    },
    '/static/': {
      // 要代理的地址
      target: 'http://localhost:3000',
      // 配置了这个可以从 http 代理到 https
      // 依赖 origin 的功能可能需要这个，比如 cookie
      changeOrigin: true,
    },
    // The style workbench frames /preview/theme from the website dev server. Forwarding the
    // page and its /_next/ assets keeps the iframe document same-origin with the admin page,
    // so both sides can compare event.origin without a cross-origin allowlist.
    '/preview/theme': {
      target: 'http://localhost:3001',
      changeOrigin: true,
    },
    '/sandbox/': {
      target: 'http://localhost:3001',
      changeOrigin: true,
    },
    '/_next/': {
      target: 'http://localhost:3001',
      changeOrigin: true,
    },
    '/markdown-themes/': {
      target: 'http://localhost:3001',
      changeOrigin: true,
    },
    '/logo.svg': {
      target: 'http://localhost:3001',
      changeOrigin: true,
    },
    '/fonts/preset/': {
      target: 'http://localhost:3001',
      changeOrigin: true,
    },
  },
};
