import { describe, expect, it } from 'vitest';
import { buildFaceCss, buildFontFamily } from './fontInject';

describe('admin fontInject sanitization', () => {
  it('blocks </style><script> breakouts and unsafe URL protocols in custom fonts', () => {
    const faceCss = buildFaceCss({
      mode: 'custom',
      faces: [
        {
          family: 'Evil"</style><script>alert(1)</script>',
          src: '/static/font/safe.woff2',
          format: 'woff2',
        },
        {
          family: 'BadProto',
          src: 'http://cdn.example.com/font.woff2',
          format: 'woff2',
        },
        {
          family: 'JsProto',
          src: 'javascript:alert(1)',
          format: 'woff2',
        },
        {
          family: 'DataProto',
          src: 'data:font/woff2;base64,AAAA',
          format: 'woff2',
        },
        {
          family: 'TabSpace',
          src: '/static/font/a\tWenKai.woff2',
          format: 'woff2',
        },
        {
          family: 'NbspSpace',
          src: '/static/font/a\u00a0WenKai.woff2',
          format: 'woff2',
        },
        {
          family: 'BracesInSrc',
          src: '/static/font/a{x}.woff2',
          format: 'woff2',
        },
        {
          family: 'SpaceInHttps',
          src: 'https://cdn.example.com/My Font.woff2',
          format: 'woff2',
        },
      ],
    });
    expect(faceCss).toBe('');

    for (const badStack of [
      '"Foo";}</style><script>alert(1)</script>',
      '"MyFont", /*',
      '"MyFont',
      '@im\\port "https://evil.example/x.css"',
      'ex\\pression(alert(1))',
    ]) {
      expect(buildFontFamily({ mode: 'custom', fontFamily: badStack })).toBe('');
    }
  });

  it('keeps valid /static/ (including spaces) and https:// custom font faces and sanitizes descriptors', () => {
    const faceCss = buildFaceCss({
      mode: 'custom',
      faces: [
        {
          family: 'My"Font;()\\',
          src: '/static/font/abc.woff2',
          format: 'woff2',
          weight: '400;color:red',
          style: 'italic',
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
          src: 'https://cdn.example.com/remote.woff2',
          format: 'woff2',
          weight: '500',
          style: 'normal',
        },
      ],
    });

    expect(faceCss).toContain('font-family:"MyFont"');
    expect(faceCss).toContain('url("/static/font/abc.woff2") format("woff2")');
    expect(faceCss).toContain('font-weight:normal;font-style:italic');
    expect(faceCss).toContain('url("/static/font/abc123.LXGW WenKai.woff2") format("woff2")');
    expect(faceCss).toContain('url("https://cdn.example.com/remote.woff2") format("woff2")');
    expect(faceCss).toContain('font-weight:500;font-style:normal');
  });

  it('enforces weight range bounds, oblique angle bounds, and non-empty /static/ filenames', () => {
    const faceCss = buildFaceCss({
      mode: 'custom',
      faces: [
        {
          family: 'EmptyStaticRoot',
          src: '/static/',
        },
        {
          family: 'EmptyStaticDir',
          src: '/static/font/',
        },
        {
          family: 'EmptyStaticQuery',
          src: '/static/font/?v=1',
        },
        {
          family: 'ValidRange',
          src: '/static/font/var.woff2',
          weight: '100 1000',
          style: 'oblique -90deg 90deg',
        },
        {
          family: 'InvalidWeightOver',
          src: '/static/font/over.woff2',
          weight: '1001',
          style: 'oblique 91deg',
        },
        {
          family: 'InvalidWeightOrder',
          src: '/static/font/rev.woff2',
          weight: '700 400',
          style: 'oblique 20deg 10deg',
        },
        {
          family: 'InvalidAngleLow',
          src: '/static/font/low.woff2',
          weight: '400',
          style: 'oblique -91deg',
        },
      ],
    });

    expect(faceCss).not.toContain('EmptyStaticRoot');
    expect(faceCss).not.toContain('EmptyStaticDir');
    expect(faceCss).not.toContain('EmptyStaticQuery');
    expect(faceCss).toContain('font-family:"ValidRange"');
    expect(faceCss).toContain('font-weight:100 1000;font-style:oblique -90deg 90deg;');
    expect(faceCss).toContain('font-family:"InvalidWeightOver"');
    expect(faceCss).toContain('url("/static/font/over.woff2");font-weight:normal;font-style:normal;');
    expect(faceCss).toContain('font-family:"InvalidWeightOrder"');
    expect(faceCss).toContain('url("/static/font/rev.woff2");font-weight:normal;font-style:normal;');
    expect(faceCss).toContain('font-family:"InvalidAngleLow"');
    expect(faceCss).toContain('url("/static/font/low.woff2");font-weight:400;font-style:normal;');
  });
});
