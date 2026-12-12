import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { AdminGuard } from 'src/provider/auth/auth.guard';
import { config } from 'src/config';
import { API_TOKEN_EXPIRES_IN_SECONDS, TokenProvider } from 'src/provider/token/token.provider';
import { ApiToken } from 'src/provider/swagger/token';
import { normalizeApiTokenScopes } from 'src/types/access/tokenScopes';

@ApiTags('token')
@UseGuards(...AdminGuard)
@ApiToken
@Controller('/api/admin/token/')
export class TokenController {
  constructor(private readonly tokenProvider: TokenProvider) {}

  @Get('')
  async getAllApiTokens() {
    const data = await this.tokenProvider.getAllAPIToken();
    return {
      statusCode: 200,
      data,
    };
  }

  @Get('/verify')
  async verifyCurrentToken(@Req() req: Request) {
    const user: any = (req as any).user || {};
    const tokenType = user.tokenType === 'api' ? 'api' : 'session';
    const scopes =
      tokenType === 'api'
        ? Array.isArray(user.scopes)
          ? user.scopes
          : ['admin:full']
        : ['admin:full'];

    return {
      statusCode: 200,
      data: {
        valid: true,
        name: user.tokenName || user.name || '',
        tokenType,
        scopes,
      },
    };
  }

  @Post()
  async createApiToken(@Body() body: { name?: string; scopes?: string[] }) {
    if (config?.demo == true || config?.demo == 'true') {
      return {
        statusCode: 401,
        message: '演示站禁止修改此项！',
      };
    }
    const name = typeof body?.name === 'string' ? body.name.trim() : '';
    if (!name) {
      throw new BadRequestException('Token name is required');
    }
    const scopes = normalizeApiTokenScopes(body?.scopes);
    const data = await this.tokenProvider.createAPIToken(name, scopes);
    return {
      statusCode: 200,
      data,
      scopes,
      expiresIn: API_TOKEN_EXPIRES_IN_SECONDS,
    };
  }

  @Delete('/:id')
  async deleteApiTokenByName(@Param('id') id: string) {
    if (config?.demo == true || config?.demo == 'true') {
      return {
        statusCode: 401,
        message: '演示站禁止修改此项！',
      };
    }
    const data = await this.tokenProvider.disableAPITokenById(id);
    return {
      statusCode: 200,
      data,
    };
  }
}
