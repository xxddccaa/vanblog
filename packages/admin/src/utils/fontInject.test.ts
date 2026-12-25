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
      ],
    });
    expect(faceCss).toBe('');

    const stack = buildFontFamily({
      mode: 'custom',
      fontFamily: '"Foo";}</style><script>alert(1)</script>',
    });
    expect(stack).toBe('');
  });

  it('keeps valid /static/ and https:// custom font faces and sanitizes descriptors', () => {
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
    expect(faceCss).toContain('url("https://cdn.example.com/remote.woff2") format("woff2")');
    expect(faceCss).toContain('font-weight:500;font-style:normal');
  });
});
