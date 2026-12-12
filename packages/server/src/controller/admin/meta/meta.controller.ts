import { Controller, Get, Req, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { version } from '../../../utils/loadConfig';
import { AdminGuard } from 'src/provider/auth/auth.guard';
import { Request } from 'express';
import { MetaProvider } from 'src/provider/meta/meta.provider';
import { getVersionFromServer } from 'src/utils/getVersion';
import { ApiToken } from 'src/provider/swagger/token';

@ApiTags('meta')
@UseGuards(...AdminGuard)
@ApiToken
@Controller('/api/admin/meta')
export class MetaController {
  constructor(private readonly metaProvider: MetaProvider) {}
  @Get()
  async getAllMeta(@Req() req: Request) {
    const meta = await this.metaProvider.getAll();
    const siteInfo = meta?.siteInfo || {};
    const serverData = await getVersionFromServer();
    const data = {
      version: version,
      latestVersion: serverData?.version || version,
      updatedAt: serverData?.updatedAt || new Date(),
      user: req.user,
      baseUrl: siteInfo.baseUrl || '',
      enableComment: siteInfo.enableComment || 'false',
      allowDomains: process.env.VAN_BLOG_ALLOW_DOMAINS || '',
      adminLogo: siteInfo.adminLogo || '',
      adminFavicon: siteInfo.adminFavicon || '',
      styleConfig: siteInfo.styleConfig || null,
    };
    return {
      statusCode: 200,
      data,
    };
  }
}
