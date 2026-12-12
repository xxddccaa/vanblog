import { afterEach, describe, expect, it } from 'vitest';
import { getAdminAssetPath } from './getAssetPath';

describe('getAdminAssetPath', () => {
  const originalNodeEnv = process.env.NODE_ENV;

  afterEach(() => {
    process.env.NODE_ENV = originalNodeEnv;
  });

  it('always keeps admin assets under /admin/ in development and production', () => {
    process.env.NODE_ENV = 'development';
    expect(getAdminAssetPath('logo.svg')).toBe('/admin/logo.svg');
    expect(getAdminAssetPath('/background.svg')).toBe('/admin/background.svg');

    process.env.NODE_ENV = 'production';
    expect(getAdminAssetPath('logo.svg')).toBe('/admin/logo.svg');
    expect(getAdminAssetPath('/background.svg')).toBe('/admin/background.svg');
  });
});
