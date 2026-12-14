import {
  Injectable,
  CanActivate,
  ExecutionContext,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { TokenProvider } from '../token/token.provider';

@Injectable()
export class TokenGuard implements CanActivate {
  logger = new Logger(TokenGuard.name);
  constructor(private readonly tokenProvider: TokenProvider) {}
  async canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest();
    return await this.validateRequest(request);
  }
  async validateRequest(request: Request) {
    const token = request.headers['token'];
    const context = await this.tokenProvider.getActiveTokenContext(token);
    if (!context) {
      throw new UnauthorizedException();
    }
    if (
      context.tokenType === 'api' &&
      context.record?.token &&
      typeof this.tokenProvider.touchTokenLastUsed === 'function'
    ) {
      void this.tokenProvider.touchTokenLastUsed(context.record.token);
    }
    const reqWithUser = request as any;
    if (reqWithUser.user && typeof reqWithUser.user === 'object') {
      reqWithUser.user.tokenType = context.tokenType;
      if (context.tokenType === 'api') {
        reqWithUser.user.scopes = context.scopes;
        reqWithUser.user.tokenName = context.record?.name || reqWithUser.user.name;
      }
    }
    return true;
  }
}
