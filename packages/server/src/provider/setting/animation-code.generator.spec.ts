import vm from 'node:vm';
import { generateAnimationCode } from './animation-code.generator';

describe('generateAnimationCode', () => {
  it('handles null, undefined, and empty inputs safely without throwing', () => {
    expect(generateAnimationCode(null)).toEqual({ css: '', script: '' });
    expect(generateAnimationCode(undefined)).toEqual({ css: '', script: '' });
    expect(generateAnimationCode('invalid')).toEqual({ css: '', script: '' });
    expect(generateAnimationCode({})).toEqual({ css: '', script: '' });
  });

  it('produces syntactically valid isolated JS when animations are enabled individually and together', () => {
    const configs = [
      { snowflake: { enabled: true, color: '#fff', count: 12, speed: 1.5, size: 2 } },
      { particles: { enabled: true, color: '#111', darkColor: '#eee', count: 20, opacity: 0.4, zIndex: -1 } },
      { heartClick: { enabled: true } },
      {
        mouseDrag: {
          enabled: true,
          color: '#00f',
          darkColor: '#fff',
          particleCount: 15,
          particleSize: 2,
          trailLength: 10,
          speed: 1,
          opacity: 0.7,
          intensity: 2,
        },
      },
      {
        snowflake: { enabled: true, color: '#abcdef', count: 8, speed: 1, size: 1 },
        mouseDrag: {
          enabled: true,
          color: '#e81111',
          darkColor: '#ffffff',
          particleCount: 15,
          particleSize: 2,
          trailLength: 10,
          speed: 1,
          opacity: 0.7,
          intensity: 2,
        },
      },
      {
        snowflake: { enabled: true, color: '#fff', count: 8, speed: 1, size: 1 },
        particles: { enabled: true, color: '#000', darkColor: '#fff', count: 10, opacity: 0.5, zIndex: -1 },
        heartClick: { enabled: true },
        mouseDrag: {
          enabled: true,
          color: '#e81111',
          darkColor: '#ffffff',
          particleCount: 15,
          particleSize: 2,
          trailLength: 10,
          speed: 1,
          opacity: 0.7,
          intensity: 2,
        },
      },
    ];

    for (const config of configs) {
      const result = generateAnimationCode(config);
      expect(() => new vm.Script(result.script)).not.toThrow();
    }
  });

  it('preserves explicit zero values instead of overriding with truthy fallbacks', () => {
    const result = generateAnimationCode({
      snowflake: { enabled: true, color: '#fff', count: 0, speed: 0, size: 0 },
      particles: { enabled: true, color: '#000', darkColor: '#fff', count: 0, opacity: 0, zIndex: 0 },
      mouseDrag: {
        enabled: true,
        color: '#e81111',
        darkColor: '#ffffff',
        particleCount: 0,
        particleSize: 0,
        trailLength: 0,
        speed: 0,
        opacity: 0,
        intensity: 0,
      },
    });

    expect(() => new vm.Script(result.script)).not.toThrow();
    expect(result.script).toContain('this.snowflakeCount = 0;');
    expect(result.script).toContain('zIndex: 0,');
    expect(result.script).toContain('opacity: 0,');
    expect(result.script).toContain('count: 0');
    expect(result.css).toContain('opacity: 0;');
    expect(result.script).toContain('particleCount: 0,');
    expect(result.script).toContain('particleSize: 0,');
    expect(result.script).toContain('trailLength: 0,');
    expect(result.script).toContain('speed: 0,');
    expect(result.script).toContain('intensity: 0');
  });

  it('sanitizes XSS payloads in colors and numeric fields', () => {
    const result = generateAnimationCode({
      snowflake: {
        enabled: true,
        color: '#fff;}</style><script>alert(1)</script>',
        count: '10;alert(2)//',
        speed: '2;alert(3)//',
        size: '1;alert(4)//',
      },
      particles: {
        enabled: true,
        color: "red';alert(5)//",
        darkColor: { bad: true },
        count: '30;alert(6)//',
        opacity: '0.5;url(javascript:alert(7))',
        zIndex: '1}alert(8)//',
      },
      mouseDrag: {
        enabled: true,
        color: "';alert(9);//",
        darkColor: 'javascript:alert(10)',
        particleCount: '12;alert(11)//',
        particleSize: '3;alert(12)//',
        trailLength: '9;alert(13)//',
        speed: '1;alert(14)//',
        opacity: '0.4;}</style><script>alert(15)</script>',
        intensity: '2;alert(16)//',
      },
    });

    expect(() => new vm.Script(result.script)).not.toThrow();
    const combined = `${result.css}\n${result.script}`;
    expect(combined).not.toMatch(/<\/style|<script|alert\(|javascript:/i);
    expect(result.css).toContain('color: #ffffff;');
    expect(result.css).toContain('text-shadow: 0 0 6px #ffffff88, 0 0 10px #ffffff66;');
    expect(result.script).toContain("color: '#e81111',");
    expect(result.script).toContain("darkColor: '#ffffff',");
  });

  it('initializes snowflake and mouseDrag immediately when document.readyState is not loading', () => {
    const result = generateAnimationCode({
      snowflake: { enabled: true, color: '#fff', count: 1, speed: 1, size: 1 },
      mouseDrag: {
        enabled: true,
        color: '#123',
        darkColor: '#456',
        particleCount: 1,
        particleSize: 1,
        trailLength: 1,
        speed: 1,
        opacity: 0.5,
        intensity: 1,
      },
    });

    const appended: any[] = [];
    const makeEl = () => ({
      className: '',
      textContent: '',
      style: {},
      width: 0,
      height: 0,
      appendChild: jest.fn(),
      getContext: () => ({
        clearRect: jest.fn(),
        save: jest.fn(),
        restore: jest.fn(),
        beginPath: jest.fn(),
        arc: jest.fn(),
        fill: jest.fn(),
      }),
    });
    const fakeDocument = {
      readyState: 'complete',
      hidden: false,
      body: {
        className: '',
        appendChild: (node: any) => appended.push(node),
      },
      documentElement: { className: '' },
      createElement: makeEl,
      addEventListener: jest.fn(),
    };
    const fakeWindow: Record<string, any> = {
      innerWidth: 1280,
      innerHeight: 720,
      matchMedia: () => ({ matches: false }),
      addEventListener: jest.fn(),
    };

    const context = vm.createContext({
      window: fakeWindow,
      document: fakeDocument,
      navigator: { maxTouchPoints: 0, userAgent: 'Mozilla/5.0' },
      requestAnimationFrame: jest.fn(),
      cancelAnimationFrame: jest.fn(),
      setTimeout,
      clearTimeout,
      Math,
    });

    expect(() => vm.runInContext(result.script, context)).not.toThrow();
    expect(appended.map((el) => el.className)).toEqual(['snow-container', 'mouse-drag-canvas']);
    expect(fakeWindow.mouseDragSystem).toBeDefined();
  });
});
