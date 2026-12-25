// https://umijs.org/config/
import { defineConfig } from '@umijs/max';
import fs from 'node:fs';
import path from 'node:path';
import defaultSettings from './defaultSettings';
import proxy from './proxy';
import routes from './routes';
const { REACT_APP_ENV } = process.env;
const rootPackage = JSON.parse(
  fs.readFileSync(path.resolve(__dirname, '../../../package.json'), 'utf8'),
);
const markdownThemeAssetVersion =
  process.env.VANBLOG_MARKDOWN_THEME_ASSET_VERSION ||
  process.env.VAN_BLOG_VERSION ||
  rootPackage.version ||
  'dev';
export default defineConfig({
  hash: true,
  base: '/admin/',
  favicons: ['/admin/logo.svg'],
  publicPath: '/admin/',
  antd: {},
  model: {},
  initialState: {},
  request: {},
  define: {
    'process.env.NEXT_PUBLIC_MARKDOWN_THEME_ASSET_VERSION': JSON.stringify(
      markdownThemeAssetVersion,
    ),
  },
  layout: {
    // https://umijs.org/zh-CN/plugins/plugin-layout
    locale: false,
    siderWidth: 208,
    ...defaultSettings,
  },
  // umi routes: https://umijs.org/docs/routing
  routes,
  access: {},
  title: false,
  proxy: proxy[REACT_APP_ENV || 'dev'],
  manifest: {
    basePath: '/admin/',
  },
  esbuildMinifyIIFE: true,
  fastRefresh: true,
  mfsu: {
    // Exclude local workspace packages so rebuilt tokens or Markdown plugins are never served stale by MFSU in dev.
    exclude: [/^@vanblog\/style-engine(\/|$)/, /^@vanblog\/markdown-plugins(\/|$)/],
  },
});
