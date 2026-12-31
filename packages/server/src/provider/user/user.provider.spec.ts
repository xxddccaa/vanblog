import { UserProvider } from './user.provider';
import { encryptPassword } from 'src/utils/crypto';

describe('UserProvider', () => {
  it('returns an empty list directly from structured storage when no users exist', async () => {
    const structuredDataService = {
      listUsers: jest.fn().mockResolvedValue([]),
    };
    const provider = new UserProvider(structuredDataService as any);

    const users = await provider.getAllUsers();

    expect(users).toEqual([]);
    expect(structuredDataService.listUsers).toHaveBeenCalledTimes(1);
  });

  it('returns null when password validation fails against structured user credentials', async () => {
    const provider = new UserProvider({
      getUserByName: jest.fn().mockResolvedValue({
        id: 1,
        name: 'dong',
        salt: 'salt',
        password: 'stored-hash',
      }),
    } as any);

    const result = await provider.validateUser('dong', 'wrong-password');

    expect(result).toBeNull();
  });

  it('keeps login successful even if salt refresh fails after authentication', async () => {
    const provider = new UserProvider({
      getUserByName: jest.fn().mockResolvedValue({
        id: 1,
        name: 'dong',
        salt: 'salt',
        password: encryptPassword('dong', 'wrong-password', 'salt'),
      }),
    } as any);
    const updateSaltSpy = jest
      .spyOn(provider, 'updateSalt')
      .mockRejectedValue(new Error('write failed'));
    const warnSpy = jest.spyOn(provider.logger, 'warn').mockImplementation(() => undefined);

    const result = await provider.validateUser('dong', 'wrong-password');

    expect(result).toEqual(
      expect.objectContaining({
        id: 1,
        name: 'dong',
      }),
    );
    expect(updateSaltSpy).toHaveBeenCalledWith(expect.objectContaining({ id: 1 }), 'wrong-password');
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('Failed to refresh user salt'));
  });

  it('rejects empty username or password when updating the current user', async () => {
    const provider = new UserProvider({
      getUserById: jest.fn(),
    } as any);

    await expect(provider.updateUser({ name: '', password: 'secret' } as any)).rejects.toThrow(
      '用户名和密码不能为空',
    );
    await expect(provider.updateUser({ name: 'admin', password: '   ' } as any)).rejects.toThrow(
      '用户名和密码不能为空',
    );
  });
});
