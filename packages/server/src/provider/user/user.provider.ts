import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { UpdateUserDto } from 'src/types/user.dto';
import type { User } from 'src/types/models';
import { Collaborator } from 'src/types/collaborator';
import {
  encryptPassword,
  hashPasswordCredential,
  makeSalt,
  verifyPasswordCredential,
  washPassword,
} from 'src/utils/crypto';
import { StructuredDataService } from 'src/storage/structured-data.service';

let dummyPasswordHash: Promise<string> | null = null;
const getDummyPasswordHash = () => {
  dummyPasswordHash = dummyPasswordHash || hashPasswordCredential(makeSalt());
  return dummyPasswordHash;
};

@Injectable()
export class UserProvider {
  logger = new Logger(UserProvider.name);
  constructor(private readonly structuredDataService: StructuredDataService) {}

  async getUser(isList?: boolean) {
    const user = await this.structuredDataService.getUserById(0);
    if (!user) {
      return null;
    }
    if (isList) {
      return {
        id: user.id,
        name: user.name,
        nickname: user.nickname,
      };
    }
    return user;
  }

  async getAllUsers() {
    return await this.structuredDataService.listUsers();
  }

  async importUsers(users: User[]) {
    for (const user of users || []) {
      if (user?.id === undefined || !user?.name) {
        continue;
      }

      const payload: any = { ...user };
      delete payload._id;
      delete payload.__v;

      await this.structuredDataService.upsertUser(payload);
    }
  }

  async washUserWithSalt() {
    const users = (await this.structuredDataService.listUsers()).filter((user) => !user.salt);
    if (users.length > 0) {
      this.logger.log(`Migrating ${users.length} legacy unsalted user accounts`);
      for (const user of users) {
        const salt = makeSalt();
        const newPassword = washPassword(user.name, user.password, salt);
        await this.structuredDataService.upsertUser({
          ...user,
          password: newPassword,
          salt,
        });
      }
    }
  }

  async validateUser(name: string, password: string) {
    const user = await this.structuredDataService.getUserByName(name);
    if (!user) {
      // Spend the same argon2 work as a real check so response time does not
      // reveal whether the username exists.
      await verifyPasswordCredential(await getDummyPasswordHash(), String(password || ''));
      return null;
    } else {
      const encryptedPassword = encryptPassword(name, password, user.salt);
      const valid = await verifyPasswordCredential(
        user.password,
        password,
        encryptedPassword,
      );
      const result = valid ? user : null;
      if (result) {
        try {
          await this.updateSalt(result, password);
        } catch (error) {
          this.logger.warn(`Failed to refresh user salt after login: ${error?.message || error}`);
        }
      }
      return result;
    }
  }

  async updateSalt(user: User, passwordInput: string) {
    const newSalt = makeSalt();
    const password = await hashPasswordCredential(passwordInput);
    await this.structuredDataService.upsertUser({
      ...user,
      salt: newSalt,
      password,
    });
  }

  private sanitizeUserResponse<T extends Record<string, any>>(user: T): Omit<T, 'password' | 'salt'> {
    const { password: _password, salt: _salt, ...safeUser } = user;
    return safeUser;
  }

  async updateUser(updateUserDto: UpdateUserDto) {
    if (
      !updateUserDto?.name ||
      typeof updateUserDto.name !== 'string' ||
      updateUserDto.name.trim().length === 0 ||
      !updateUserDto?.password ||
      typeof updateUserDto.password !== 'string' ||
      updateUserDto.password.trim().length === 0
    ) {
      throw new BadRequestException('用户名和密码不能为空');
    }

    const currUser = await this.structuredDataService.getUserById(0);

    if (!currUser) {
      throw new NotFoundException();
    } else {
      const password = await hashPasswordCredential(updateUserDto.password);
      const nextUser = {
        ...currUser,
        ...updateUserDto,
        id: currUser.id,
        type: currUser.type || ('admin' as const),
        _id: currUser._id,
        password,
        salt: currUser.salt,
      };
      await this.structuredDataService.upsertUser(nextUser);
      return this.sanitizeUserResponse(nextUser);
    }
  }

  async getNewId() {
    return await this.structuredDataService.nextUserId();
  }

  async getCollaboratorByName(name: string) {
    const collaborator = await this.structuredDataService.getUserByName(name);
    if (collaborator?.type === 'collaborator') {
      return collaborator;
    }
    return null;
  }

  async getCollaboratorById(id: number) {
    const collaborator = await this.structuredDataService.getUserById(id);
    if (collaborator?.type === 'collaborator') {
      return collaborator;
    }
    return null;
  }

  async getAllCollaborators(isList?: boolean) {
    const collaborators = await this.structuredDataService.getUsersByType('collaborator');
    if (isList) {
      return collaborators.map((item) => ({
        id: item.id,
        name: item.name,
        nickname: item.nickname,
      }));
    }
    return collaborators.map((item) => ({
      ...item,
      password: undefined,
      salt: undefined,
    }));
  }

  async createCollaborator(collaboratorDto: Collaborator) {
    const { name } = collaboratorDto;
    const oldData = await this.getCollaboratorByName(name);
    if (oldData) {
      throw new ForbiddenException('已有为该用户名的协作者，不可重复创建！');
    }
    const salt = makeSalt();
    const created = {
      ...collaboratorDto,
      _id: randomUUID(),
      id: await this.getNewId(),
      type: 'collaborator' as const,
      password: await hashPasswordCredential(collaboratorDto.password),
      salt,
      createdAt: new Date(),
    };
    await this.structuredDataService.upsertUser(created);
    return this.sanitizeUserResponse(created);
  }

  async updateCollaborator(collaboratorDto: Collaborator) {
    const { name } = collaboratorDto;
    const oldData = await this.getCollaboratorByName(name);
    if (!oldData) {
      throw new ForbiddenException('没有此协作者！无法更新！');
    }
    const salt = makeSalt();
    const password = await hashPasswordCredential(collaboratorDto.password);
    const updated = {
      ...oldData,
      ...collaboratorDto,
      _id: oldData._id,
      id: oldData.id,
      type: 'collaborator' as const,
      password,
      salt,
    };
    await this.structuredDataService.upsertUser(updated);
    return this.sanitizeUserResponse(updated);
  }

  async deleteCollaborator(id: number) {
    const existing = await this.getCollaboratorById(id);
    if (!existing) {
      return;
    }
    await this.structuredDataService.deleteUserById(existing.id);
  }
}
