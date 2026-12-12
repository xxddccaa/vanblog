import { Controller, Get, Optional, Res } from '@nestjs/common';
import { Response } from 'express';
import { AppService } from './app.service';
import { MetaProvider } from './provider/meta/meta.provider';
import { PublicMaskProvider } from './provider/public-mask/public-mask.provider';

@Controller()
export class AppController {
  constructor(
    private readonly appService: AppService,
    private readonly metaProvider: MetaProvider,
    @Optional() private readonly publicMaskProvider?: PublicMaskProvider,
  ) {}

  @Get()
  getHello(): string {
    return this.appService.getHello();
  }

  @Get('favicon.ico')
  async getFavicon(@Res() res: Response) {
    return this.redirectToFavicon(res);
  }

  @Get('static/img/favicon.ico')
  async getRewrittenFavicon(@Res() res: Response) {
    return this.redirectToFavicon(res);
  }

  private isLoopFaviconTarget(value: string) {
    return value === '/favicon.ico' || value === '/static/img/favicon.ico';
  }

  private async resolveCandidateFavicon(value?: string) {
    const trimmed = String(value || '').trim();
    if (!trimmed || this.isLoopFaviconTarget(trimmed)) {
      return '';
    }
    if (this.publicMaskProvider) {
      // The redirect target is public; fall back to the next icon candidate if it would
      // reveal a masked term.
      const masker = await this.publicMaskProvider.getMasker();
      if (masker.hasHit(trimmed)) {
        return '';
      }
    }
    return trimmed;
  }

  private async redirectToFavicon(res: Response) {
    const siteInfo = await this.metaProvider.getSiteInfo();
    const candidates = [siteInfo?.favicon, siteInfo?.authorLogo, siteInfo?.siteLogo];
    let resolved = '';
    for (const candidate of candidates) {
      resolved = await this.resolveCandidateFavicon(candidate);
      if (resolved) {
        break;
      }
    }

    res.redirect(resolved || '/logo.svg');
  }
}
