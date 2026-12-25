import { BadRequestException } from '@nestjs/common';
import {
  normalizeFontSetting,
  normalizeStoredFontSetting,
  validateFontSetting,
} from './fontSetting';

describe('fontSetting', () => {
  it('filters empty comma segments in fontFamily and accepts CSS Fonts Level 4 variable weights and valid oblique angles', () => {
    const valid = validateFontSetting({
      mode: 'custom',
      scope: 'site',
      fontFamily: 'Inter, , "PingFang SC", , sans-serif',
      faces: [
        {
          family: 'VarFont',
          src: '/static/font/abc123.VarFont.woff2',
          weight: '1 1000',
          style: 'oblique -15deg 30deg',
          format: 'woff2',
        },
        {
          family: 'RemoteFont',
          src: 'https://fonts.example.com/remote.woff2',
          weight: '100 1000',
          style: 'oblique 14deg',
          format: 'woff2',
        },
      ],
    });

    expect(valid.fontFamily).toBe('Inter, "PingFang SC", sans-serif');
    expect(valid.faces[0].weight).toBe('1 1000');
    expect(valid.faces[0].style).toBe('oblique -15deg 30deg');
    expect(valid.faces[1].weight).toBe('100 1000');
    expect(valid.faces[1].style).toBe('oblique 14deg');
  });

  it('rejects bare /static/ paths, traversal, disallowed protocols, CSS injection, inverted weights, and out-of-range oblique angles', () => {
    const badSrcs = [
      '/static/',
      '/static/font/',
      '/static/?v=1',
      '/static/#hash',
      '/static/font/%20',
      '/static/../secret.woff2',
      '/static/%2e%2e/secret.woff2',
      'http://cdn.example.com/font.woff2',
      'javascript:alert(1)',
      'data:font/woff2;base64,AAAA',
    ];

    for (const src of badSrcs) {
      expect(() =>
        validateFontSetting({
          mode: 'custom',
          faces: [{ family: 'TestFont', src, format: 'woff2' }],
        }),
      ).toThrow(BadRequestException);
    }

    for (const badWeight of ['0', '1001', '900 100', '400;}</style>']) {
      expect(() =>
        validateFontSetting({
          mode: 'custom',
          faces: [{ family: 'TestFont', src: '/static/font/a.woff2', weight: badWeight }],
        }),
      ).toThrow(BadRequestException);
    }

    for (const badStyle of ['oblique 999deg', 'oblique 91deg', 'oblique -91deg', 'oblique 20deg -10deg']) {
      expect(() =>
        validateFontSetting({
          mode: 'custom',
          faces: [{ family: 'TestFont', src: '/static/font/a.woff2', style: badStyle }],
        }),
      ).toThrow(BadRequestException);
    }

    expect(() =>
      validateFontSetting({
        mode: 'custom',
        fontFamily: 'Inter;}</style><script>alert(1)</script>',
      }),
    ).toThrow(BadRequestException);

    expect(() =>
      validateFontSetting({
        mode: 'custom',
        fontFamily: ' , , ',
      }),
    ).toThrow(BadRequestException);
  });

  it('merges valid updates over base and drops unsafe legacy entries in normalizeStoredFontSetting', () => {
    const merged = normalizeFontSetting(
      { scope: 'site', fontFamily: 'Inter, , sans-serif' },
      {
        mode: 'custom',
        scope: 'body',
        cnFont: 'system',
        enFont: 'system',
        fontFamily: 'Georgia',
        faces: [{ family: 'Legacy', src: '/static/font/legacy.woff2', format: 'woff2' }],
      },
    );
    expect(merged.scope).toBe('site');
    expect(merged.fontFamily).toBe('Inter, sans-serif');
    expect(merged.faces).toHaveLength(1);

    const stored = normalizeStoredFontSetting({
      mode: 'custom',
      fontFamily: 'Inter;alert(1)',
      faces: [
        { family: 'BadBare', src: '/static/' },
        { family: 'BadAngle', src: '/static/font/a.woff2', style: 'oblique 999deg' },
        { family: 'Good', src: '/static/font/good.woff2', weight: '100 1000', style: 'oblique 10deg' },
      ],
    });
    expect(stored.fontFamily).toBe('');
    expect(stored.faces).toEqual([
      {
        family: 'Good',
        src: '/static/font/good.woff2',
        weight: '100 1000',
        style: 'oblique 10deg',
      },
    ]);
  });
});
