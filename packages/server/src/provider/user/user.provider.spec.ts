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

  it('strips password and salt from responses and ignores spoofed id/type in updateUser and collaborator mutations', async () => {
    const upsertUser = jest.fn().mockResolvedValue(undefined);
    const deleteUserById = jest.fn().mockResolvedValue(undefined);
    const getUserById = jest.fn().mockImplementation(async (id: number) => {
      if (id === 0) {
        return {
          _id: 'admin-rec',
          id: 0,
          name: 'admin',
          password: 'old-password-hash',
          salt: 'old-salt',
          type: 'admin',
        };
      }
      if (id === 5) {
        return {
          _id: 'collab-rec',
          id: 5,
          name: 'alice',
          password: 'collab-old-hash',
          salt: 'collab-old-salt',
          type: 'collaborator',
        };
      }
      return null;
    });
    const getUserByName = jest
      .fn()
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({
        _id: 'collab-rec',
        id: 5,
        name: 'alice',
        password: 'collab-old-hash',
        salt: 'collab-old-salt',
        type: 'collaborator',
      });

    const provider = new UserProvider({
      getUserById,
      getUserByName,
      nextUserId: jest.fn().mockResolvedValue(5),
      upsertUser,
      deleteUserById,
    } as any);

    const updatedAdmin = await provider.updateUser({
      id: 99,
      type: 'collaborator',
      name: 'admin-new',
      password: 'new-secret-password',
    } as any);
    expect(updatedAdmin).not.toHaveProperty('password');
    expect(updatedAdmin).not.toHaveProperty('salt');
    expect(upsertUser).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ id: 0, type: 'admin', name: 'admin-new' }),
    );

    const createdCollab = await provider.createCollaborator({
      id: 0,
      type: 'admin',
      name: 'alice',
      password: 'collab-password',
    } as any);
    expect(createdCollab).not.toHaveProperty('password');
    expect(createdCollab).not.toHaveProperty('salt');
    expect(upsertUser).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ id: 5, type: 'collaborator', name: 'alice' }),
    );

    const updatedCollab = await provider.updateCollaborator({
      id: 0,
      type: 'admin',
      name: 'alice',
      password: 'collab-password-2',
    } as any);
    expect(updatedCollab).not.toHaveProperty('password');
    expect(updatedCollab).not.toHaveProperty('salt');
    expect(upsertUser).toHaveBeenNthCalledWith(
      3,
      expect.objectContaining({ id: 5, type: 'collaborator', name: 'alice' }),
    );

    await provider.deleteCollaborator(0);
    expect(deleteUserById).not.toHaveBeenCalled();
    await provider.deleteCollaborator(5);
    expect(deleteUserById).toHaveBeenCalledWith(5);
  });
});
