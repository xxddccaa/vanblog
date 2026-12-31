import {
  Controller,
  Request,
  Post,
  UseGuards,
  Put,
  Get,
  Body,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { ApiTags } from '@nestjs/swagger';
import { config } from 'src/config/index';
import { ZodValidationPipe } from 'src/pipe/zod-validation.pipe';
import {
  authRestoreBodySchema,
  updateAuthUserSchema,
  type AuthRestoreBodyInput,
} from 'src/types/validation.schemas';
import { UpdateUserDto } from 'src/types/user.dto';
import { AdminGuard } from 'src/provider/auth/auth.guard';
import { AuthProvider } from 'src/provider/auth/auth.provider';
import { LogProvider } from 'src/provider/log/log.provider';
import { UserProvider } from 'src/provider/user/user.provider';
import { getLoginRetryKeys, LoginGuard } from 'src/provider/auth/login.guard';
import { RateLimit, RateLimitGuard } from 'src/provider/rate-limit';
import { TokenProvider } from 'src/provider/token/token.provider';
import { CacheProvider } from 'src/provider/cache/cache.provider';
import { InitProvider } from 'src/provider/init/init.provider';
import { PipelineProvider } from 'src/provider/pipeline/pipeline.provider';
import { ApiToken } from 'src/provider/swagger/token';
import { getNetIp, getRequestIp } from 'src/provider/log/utils';
import * as crypto from 'crypto';

export function isTimingSafeStringEqual(provided: unknown, expected: unknown): boolean {
  if (typeof provided !== 'string' || typeof expected !== 'string' || !provided || !expected) {
    return false;
  }
  const providedBuf = Buffer.from(provided, 'utf8');
  const expectedBuf = Buffer.from(expected, 'utf8');
  if (providedBuf.length !== expectedBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(providedBuf, expectedBuf);
}

@ApiTags('auth')
@Controller('/api/admin/auth/')
export class AuthController {
  private readonly logger = new Logger(AuthController.name);

  constructor(
    private readonly authProvider: AuthProvider,
    private readonly userProvider: UserProvider,
    private readonly logProvider: LogProvider,
    private readonly tokenProvider: TokenProvider,
    private readonly cacheProvider: CacheProvider,
    private readonly initProvider: InitProvider,
    private readonly pipelineProvider: PipelineProvider,
  ) {}

  private async clearLoginRetryCounter(request: any) {
    try {
      const keys = getLoginRetryKeys(request);
      await Promise.all([
        this.cacheProvider.del(keys.configurable),
        this.cacheProvider.del(keys.baseline),
      ]);
    } catch {
      // Login must still succeed even if retry counters cannot be cleared.
    }
  }

  private async ensureSensitiveRecoveryRequestIsPrivate(request: any) {
    const network = await getNetIp(request);
    if (!network.valid || !network.isPrivate) {
      throw new UnauthorizedException({
        statusCode: 401,
        message: '敏感恢复入口仅允许在受信任网络中使用',
      });
    }
  }

  /** Login auditing is best effort and must never take the process down. */
  private recordLoginAttempt(request: any, success: boolean) {
    void Promise.resolve()
      .then(() => this.logProvider.login(request, success))
      .catch((error) => {
        this.logger.warn(`Failed to record login attempt: ${error?.message || error}`);
      });
  }

  @UseGuards(LoginGuard, AuthGuard('local'))
  @Post('/login')
  async login(@Request() request: any) {
    if (request?.user?.fail) {
      this.recordLoginAttempt(request, false);
      throw new UnauthorizedException({
        statusCode: 401,
        message: '用户名或密码错误！',
      });
    }
    // 能到这里登陆就成功了
    this.recordLoginAttempt(request, true);
    await this.clearLoginRetryCounter(request);
    const data = await this.authProvider.login(request.user);
    this.pipelineProvider.dispatchEvent('login', {
      user: data?.user,
    });
    return {
      statusCode: 200,
      data,
    };
  }

  @Post('/logout')
  async logout(@Request() request: any) {
    const token = request.headers['token'];
    if (!token) {
      throw new UnauthorizedException({
        statusCode: 401,
        message: '无登录凭证！',
      });
    }
    this.pipelineProvider.dispatchEvent('logout', {});
    await this.tokenProvider.disableToken(token);
    return {
      statusCode: 200,
      data: '登出成功！',
    };
  }

  @UseGuards(RateLimitGuard)
  @RateLimit({
    scope: 'auth:restore',
    limit: 5,
    windowSeconds: 15 * 60,
    message: 'Too many restore attempts, please try again later',
  })
  @Post('/restore')
  async restore(
    @Request() request: Request,
    @Body(new ZodValidationPipe(authRestoreBodySchema)) body: AuthRestoreBodyInput,
  ) {
    await this.ensureSensitiveRecoveryRequestIsPrivate(request);
    const token = body?.key;
    const keyInCache = await this.cacheProvider.get('restoreKey');
    if (!isTimingSafeStringEqual(token, keyInCache)) {
      throw new UnauthorizedException({
        statusCode: 401,
        message: '恢复密钥错误！',
      });
    }
    await this.userProvider.updateUser({
      name: body.name,
      password: body.password,
    });
    await this.initProvider.initRestoreKey();
    setTimeout(() => {
      // 在前端清理 localStore 之后
      this.tokenProvider.disableAll();
    }, 1000);

    return {
      statusCode: 200,
      data: '重置成功！',
    };
  }

  @UseGuards(...AdminGuard)
  @ApiToken
  @Put()
  async updateUser(
    @Body(new ZodValidationPipe(updateAuthUserSchema)) updateUserDto: UpdateUserDto,
  ) {
    if (config?.demo == true || config?.demo == 'true') {
      return { statusCode: 401, message: '演示站禁止修改账号密码！' };
    }
    const data = await this.userProvider.updateUser(updateUserDto);
    setTimeout(() => {
      // 在前端清理 localStore 之后
      this.tokenProvider.disableAll();
    }, 1000);
    return {
      statusCode: 200,
      data,
    };
  }

  @Get('/debug-token')
  async debugToken(@Request() request: any) {
    await this.ensureSensitiveRecoveryRequestIsPrivate(request);
    const secret = config.debugSuperToken;
    const provided = request.get?.('x-debug-super-token');

    if (!secret) {
      throw new UnauthorizedException({
        statusCode: 401,
        message: 'debug token disabled',
      });
    }
    const providedToken = Array.isArray(provided) ? provided[0] : provided;
    if (!isTimingSafeStringEqual(providedToken, secret)) {
      throw new UnauthorizedException({
        statusCode: 401,
        message: 'debug token invalid',
      });
    }

    const user = await this.userProvider.getUser();
    const data = await this.authProvider.login({
      id: 0,
      name: user?.name || 'debug-admin',
      type: 'admin',
      nickname: user?.nickname || 'debug-admin',
      permissions: ['all'],
    });

    return {
      statusCode: 200,
      data,
    };
  }
}
