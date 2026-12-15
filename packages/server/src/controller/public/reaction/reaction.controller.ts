import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { ReactionProvider } from 'src/provider/reaction/reaction.provider';

function applyPrivateNoStoreHeaders(res?: Response) {
  if (!res || typeof res.setHeader !== 'function') {
    return;
  }
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('CDN-Cache-Control', 'no-store');
  res.setHeader('Cloudflare-CDN-Cache-Control', 'no-store');
  res.setHeader('Vary', 'Cookie');
}

@ApiTags('public-reactions')
@Controller('/api/public')
export class PublicReactionController {
  constructor(private readonly reactionProvider: ReactionProvider) {}

  @Get('/article/:id/reactions')
  async getArticleReactions(
    @Param('id') id: string,
    @Req() req: Request,
    @Res({ passthrough: true }) res?: Response,
  ) {
    applyPrivateNoStoreHeaders(res);
    const data = await this.reactionProvider.getPublicReactions(id, req, res);
    return {
      statusCode: 200,
      data,
    };
  }

  @Post('/article/:id/reactions')
  @HttpCode(200)
  async setArticleReaction(
    @Param('id') id: string,
    @Body() body: unknown,
    @Req() req: Request,
    @Res({ passthrough: true }) res?: Response,
  ) {
    applyPrivateNoStoreHeaders(res);
    try {
      const data = await this.reactionProvider.setPublicReaction(id, body, req, res);
      return {
        statusCode: 200,
        data,
      };
    } catch (error: any) {
      const retryAfterSeconds = Number(error?.getResponse?.()?.retryAfterSeconds || 0);
      if (retryAfterSeconds > 0 && res && typeof res.setHeader === 'function') {
        res.setHeader('Retry-After', String(retryAfterSeconds));
      }
      throw error;
    }
  }
}
