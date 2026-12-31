import { Injectable, Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { createHash, randomUUID } from 'node:crypto';
import { SettingProvider } from '../setting/setting.provider';
import { StructuredDataService } from 'src/storage/structured-data.service';
import { ApiTokenScope, normalizeApiTokenScopes } from 'src/types/access/tokenScopes';

export const API_TOKEN_EXPIRES_IN_SECONDS = 60 * 60 * 24 * 90;
const TOKEN_LAST_USED_THROTTLE_MS = 60 * 1000;

function getStoredToken(token: string) {
  return `sha256:${createHash('sha256').update(token).digest('hex')}`;
}

@Injectable()
export class TokenProvider {
  logger = new Logger(TokenProvider.name);
  timer = null;
  private readonly lastTouchAtMap = new Map<string, number>();

  constructor(
    private readonly jwtService: JwtService,
    private readonly settingProvider: SettingProvider,
    private readonly structuredDataService: StructuredDataService,
  ) {}

  async getAllAPIToken() {
    this.logger.log('Listing all active API tokens');
    const tokens = await this.structuredDataService.listTokens({ userId: 666666, disabled: false });
    return tokens.map(({ token: _token, ...item }) => item) as any;
  }

  async getAllTokens() {
    return (await this.structuredDataService.listTokens()) as any;
  }

  async importTokens(tokens: any[]) {
    for (const token of tokens || []) {
      if (!token?.token) {
        continue;
      }

      const payload = {
        ...token,
        _id: token._id ? String(token._id) : randomUUID(),
      };
      delete payload.__v;

      await this.structuredDataService.upsertToken(payload);
    }
  }

  async disableAPIToken(token: string) {
    const storedToken = getStoredToken(token);
    await this.structuredDataService.updateTokenDisabledByToken(storedToken, true);
    await this.structuredDataService.updateTokenDisabledByToken(token, true);
  }

  async disableAPITokenByName(name: string) {
    await this.structuredDataService.updateTokenDisabledByName(name, true);
  }

  async disableAPITokenById(id: string) {
    await this.structuredDataService.updateTokenDisabledByRecordId(id, true);
  }

  async createAPIToken(name: string, scopes?: ApiTokenScope[]) {
    this.logger.log('Creating API token');
    const expiresIn = API_TOKEN_EXPIRES_IN_SECONDS;
    const normalizedScopes = normalizeApiTokenScopes(scopes);
    const token = this.jwtService.sign(
      {
        sub: 0,
        username: name,
        role: 'admin',
        tokenType: 'api',
        scopes: normalizedScopes,
      },
      {
        expiresIn,
      },
    );
    // Conventionally, userId 666666 identifies API tokens in vanblog_tokens.
    const storedToken = getStoredToken(token);
    await this.structuredDataService.upsertToken({
      _id: randomUUID(),
      userId: 666666,
      name,
      token: storedToken,
      expiresIn,
      createdAt: new Date(),
      disabled: false,
      scopes: normalizedScopes,
    });
    return token;
  }

  async createToken(payload: any) {
    this.logger.debug(`Creating session token for user ${payload.username}`);
    const loginSetting = await this.settingProvider.getLoginSetting();
    const expiresIn = loginSetting?.expiresIn || 3600 * 24 * 7;
    const token = this.jwtService.sign(payload, {
      expiresIn,
    });
    await this.structuredDataService.upsertToken({
      _id: randomUUID(),
      userId: payload.sub,
      token: getStoredToken(token),
      expiresIn,
      createdAt: new Date(),
      disabled: false,
    });
    return token;
  }

  async disableToken(token: string) {
    const storedToken = getStoredToken(token);
    await this.structuredDataService.updateTokenDisabledByToken(storedToken, true);
    await this.structuredDataService.updateTokenDisabledByToken(token, true);
  }

  async disableAll() {
    await this.structuredDataService.updateTokensDisabledByUserFilters({ disabled: false });
  }

  async disableAllAdmin() {
    await this.structuredDataService.updateTokensDisabledByUserFilters({
      disabled: false,
      userId: 0,
    });
  }

  async disableAllCollaborator() {
    await this.structuredDataService.updateTokensDisabledByUserFilters({
      disabled: false,
      userIdNot: 0,
    });
  }

  async disableByUserId(id: number) {
    await this.structuredDataService.updateTokensDisabledByUserFilters({
      disabled: false,
      userId: id,
    });
  }

  async getActiveTokenContext(token: string) {
    if (!token || typeof token !== 'string') {
      return null;
    }

    const record = await this.getActiveTokenRecord(token);
    if (!record?.token) {
      return null;
    }

    let payload: any;
    try {
      payload = await this.jwtService.verifyAsync(token, { secret: global.jwtSecret });
    } catch {
      return null;
    }

    const isApiToken = record.userId === 666666 || payload?.tokenType === 'api';
    // Legacy API tokens predate the scopes column and keep admin:full only when scopes are unset everywhere.
    const scopes = isApiToken
      ? Array.isArray(record.scopes)
        ? record.scopes
        : Array.isArray(payload?.scopes)
          ? payload.scopes
          : ['admin:full']
      : undefined;

    return {
      record,
      payload,
      tokenType: isApiToken ? ('api' as const) : ('session' as const),
      scopes,
    };
  }

  async touchTokenLastUsed(storedToken: string) {
    if (!storedToken) {
      return;
    }
    const nowMs = Date.now();
    const lastTouchedAt = this.lastTouchAtMap.get(storedToken);
    if (lastTouchedAt !== undefined && nowMs - lastTouchedAt < TOKEN_LAST_USED_THROTTLE_MS) {
      return;
    }
    if (this.lastTouchAtMap.size > 1000) {
      this.lastTouchAtMap.clear();
    }
    this.lastTouchAtMap.set(storedToken, nowMs);
    const now = new Date(nowMs);
    try {
      await this.structuredDataService?.updateTokenLastUsedAt?.(storedToken, now);
    } catch (error) {
      this.lastTouchAtMap.delete(storedToken);
      this.logger.warn(`Failed to update API token lastUsedAt: ${error?.message || error}`);
    }
  }

  async getValidTokenPayload(token: string) {
    const context = await this.getActiveTokenContext(token);
    return context?.payload || null;
  }

  async checkToken(token: string) {
    return Boolean(await this.getValidTokenPayload(token));
  }

  private async getActiveTokenRecord(token: string) {
    const storedToken = getStoredToken(token);
    const pgToken =
      (await this.structuredDataService.getTokenByToken(storedToken)) ||
      (await this.structuredDataService.getTokenByToken(token));
    if (!pgToken || pgToken.disabled) {
      return null;
    }
    return pgToken as any;
  }

  async checkAdminToken(token: string) {
    const payload = await this.getValidTokenPayload(token);
    if (!payload) {
      return false;
    }
    return payload.sub === 0 || payload.type === 'admin' || payload.role === 'admin';
  }

  async checkSuperAdminSessionToken(token: string) {
    const tokenRecord = await this.getActiveTokenRecord(token);
    if (!tokenRecord || tokenRecord.userId !== 0) {
      return false;
    }
    const payload = await this.getValidTokenPayload(token);
    if (!payload) {
      return false;
    }
    return payload.sub === 0 || payload.type === 'admin';
  }
}
