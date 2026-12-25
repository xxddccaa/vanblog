// @vitest-environment jsdom
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import FontStyle, { buildFontCss } from '../components/FontStyle';
import type { FontSettingProp } from '../api/getAllData';

describe('FontStyle XSS and CSS injection hardening', () => {
  it('blocks </style><script> breakouts and CSS escape sequences in custom font fields', () => {
    const malicious: FontSettingProp = {
      mode: 'custom',
      scope: 'body',
      fontFamily: '"Foo";}</style><script>alert(1)</script>',
      faces: [
        {
          family: 'Bad"</style><script>alert(2)</script>\\;()',
          src: '/static/font/safe.woff2',
          format: 'woff2"</style>',
          weight: '400;}</style>',
          style: 'normal;expression(alert(3))',
        },
        {
          family: 'BreakoutFamily',
          src: '/static/font/a.woff2")</style><script>alert(4)</script>',
          format: 'woff2',
        },
      ],
    };

    const css = buildFontCss(malicious);
    const html = renderToStaticMarkup(<FontStyle font={malicious} />);

    expect(css).not.toMatch(/<\/style|<script|expression\(|@import/i);
    expect(css).not.toContain('alert(');
    expect(css).not.toContain('BreakoutFamily');
    expect(html).not.toMatch(/<script/i);
  });

  it('rejects disallowed font face URL protocols and path traversal', () => {
    const badSrcs = [
      'javascript:alert(1)',
      'data:font/woff2;base64,AAAA',
      'http://cdn.example.com/font.woff2',
      '//cdn.example.com/font.woff2',
      '/static/../secret.woff2',
      '/static/font/a\tWenKai.woff2',
      '/static/font/a\nWenKai.woff2',
      '/static/font/a\u00a0WenKai.woff2',
      '/static/font/a{x}.woff2',
      '/static/',
      '/static/font/',
      '/static/?v=1',
      '/static/font/%20',
      'https://cdn.example.com/My Font.woff2',
      '/other/font.woff2',
      'https://user:pass@cdn.example.com/font.woff2',
    ];

    for (const src of badSrcs) {
      const css = buildFontCss({
        mode: 'custom',
        scope: 'body',
        faces: [{ family: 'TestFont', src, format: 'woff2' }],
      });
      expect(css).toBe('');
    }
  });

  it('strips breakout punctuation from non-keyword face values and ignores prototype preset keys', () => {
    const css = buildFontCss({
      mode: 'custom',
      scope: 'site',
      fontFamily: '"Safe\\Font;()\r\n", sans-serif',
      faces: [
        {
          family: 'Face"\\;<>()\r\nName',
          src: '/static/font/safe.woff2',
          weight: '700',
          style: 'italic',
          format: 'woff2',
        },
      ],
    });

    expect(css).toContain('font-family: "FaceName"');
    expect(css).toContain('font-weight: 700');
    expect(css).toContain('font-style: italic');
    expect(css).not.toContain('\\');
    expect(css).not.toContain('()');
    expect(css).not.toContain('Safe;');

    expect(
      buildFontCss({
        mode: 'custom',
        scope: 'body',
        fontFamily: '"MyFont", /*',
      }),
    ).toBe('');
    expect(
      buildFontCss({
        mode: 'custom',
        scope: 'body',
        fontFamily: '"MyFont',
      }),
    ).toBe('');
    expect(
      buildFontCss({
        mode: 'custom',
        scope: 'body',
        fontFamily: '@im\\port "https://evil.example/x.css"',
      }),
    ).toBe('');
    expect(
      buildFontCss({
        mode: 'custom',
        scope: 'body',
        fontFamily: 'ex\\pression(alert(1))',
      }),
    ).toBe('');

    expect(
      buildFontCss({
        mode: 'preset',
        scope: 'body',
        enFont: 'toString',
        cnFont: 'constructor',
      }),
    ).toBe('');
  });

  it('renders valid custom /static/ and https:// fonts cleanly', () => {
    const valid: FontSettingProp = {
      mode: 'custom',
      scope: 'body',
      fontFamily: '"MyFont", "PingFang SC", sans-serif',
      faces: [
        {
          family: 'MyFont',
          src: '/static/font/abc.MyFont.woff2',
          format: 'woff2',
          weight: '400',
          style: 'normal',
        },
        {
          family: 'LXGW WenKai',
          src: '/static/font/abc123.LXGW WenKai.woff2',
          format: 'woff2',
          weight: '400',
          style: 'normal',
        },
        {
          family: 'RemoteFont',
          src: 'https://fonts.example.com/RemoteFont.woff2',
          format: 'woff2',
          weight: '1 1000',
          style: 'oblique -10deg 20deg',
        },
      ],
    };

    const html = renderToStaticMarkup(<FontStyle font={valid} />);
    expect(html).toContain('@font-face');
    expect(html).toContain('url("/static/font/abc.MyFont.woff2")');
    expect(html).toContain('url("/static/font/abc123.LXGW WenKai.woff2")');
    expect(html).toContain('url("https://fonts.example.com/RemoteFont.woff2")');
    expect(html).toContain('font-weight: 1 1000');
    expect(html).toContain('font-style: oblique -10deg 20deg');
    expect(html).toContain('data-precedence="vanblog-font"');
    expect(html).toContain('data-href="vanblog-font-custom-body"');
  });

  it('strips empty comma segments from fontFamily and drops out-of-range oblique angles and inverted weights', () => {
    const css = buildFontCss({
      mode: 'custom',
      scope: 'body',
      fontFamily: 'Inter, , "PingFang SC", , sans-serif',
      faces: [
        {
          family: 'AngleTest',
          src: '/static/font/angle.woff2',
          weight: '900 100',
          style: 'oblique 999deg',
          format: 'woff2',
        },
      ],
    });

    expect(css).toContain('font-family: Inter, "PingFang SC", sans-serif !important;');
    expect(css).not.toContain(', ,');
    expect(css).not.toContain('font-weight:');
    expect(css).not.toContain('font-style:');
  });
});
