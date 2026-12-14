import { Body, Controller, Get, Optional, Put, Post, UseGuards } from '@nestjs/common';

import { ApiTags } from '@nestjs/swagger';
import { config } from 'src/config/index';
import {
  LayoutSetting,
  LoginSetting,
  StaticSetting,
  AdminLayoutSetting,
  defaultAdminLayoutSetting,
  AdminThemeSetting,
  defaultAdminThemeSetting,
  FontSetting,
} from 'src/types/setting.dto';
import { AdminGuard } from 'src/provider/auth/auth.guard';
import { ISRProvider } from 'src/provider/isr/isr.provider';
import { SearchIndexProvider } from 'src/provider/search-index/search-index.provider';
import { SettingProvider } from 'src/provider/setting/setting.provider';
import { ApiToken } from 'src/provider/swagger/token';

@ApiTags('setting')
@UseGuards(...AdminGuard)
@ApiToken
@Controller('/api/admin/setting')
export class SettingController {
  constructor(
    private readonly settingProvider: SettingProvider,
    private readonly isrProvider: ISRProvider,
    @Optional() private readonly searchIndexProvider?: SearchIndexProvider,
  ) {}

  @Get('static')
  async getStaticSetting() {
    const res = await this.settingProvider.getStaticSetting();
    return {
      statusCode: 200,
      data: res,
    };
  }

  @Put('static')
  async updateStaticSetting(@Body() body: Partial<StaticSetting>) {
    if (config?.demo == true || config?.demo == 'true') {
      return {
        statusCode: 401,
        message: '演示站禁止修改此项！',
      };
    }
    const res = await this.settingProvider.updateStaticSetting(body);
    return {
      statusCode: 200,
      data: res,
    };
  }
  @Put('layout')
  async updateLayoutSetting(@Body() body: LayoutSetting) {
    if (config?.demo == true || config?.demo == 'true') {
      return {
        statusCode: 401,
        message: '演示站禁止修改定制化设置！',
      };
    }
    const res = await this.settingProvider.updateLayoutSetting(body);
    this.isrProvider.activeAll('更新 layout 设置');
    return {
      statusCode: 200,
      data: res,
    };
  }
  @Get('layout')
  async getLayoutSetting() {
    const res = await this.settingProvider.getLayoutSetting();
    return {
      statusCode: 200,
      data: res,
    };
  }
  @Put('font')
  async updateFontSetting(@Body() body: Partial<FontSetting>) {
    if (config?.demo == true || config?.demo == 'true') {
      return {
        statusCode: 401,
        message: '演示站禁止修改字体设置！',
      };
    }
    const res = await this.settingProvider.updateFontSetting(body);
    this.isrProvider.activeAll('更新 font 设置');
    return {
      statusCode: 200,
      data: res,
    };
  }
  @Get('font')
  async getFontSetting() {
    const res = await this.settingProvider.getFontSetting();
    return {
      statusCode: 200,
      data: res,
    };
  }
  @Put('login')
  async updateLoginSetting(@Body() body: LoginSetting) {
    if (config?.demo == true || config?.demo == 'true') {
      return {
        statusCode: 401,
        message: '演示站禁止修改登录安全策略设置！',
      };
    }
    const res = await this.settingProvider.updateLoginSetting(body);
    return {
      statusCode: 200,
      data: res,
    };
  }
  @Get('login')
  async getLoginSetting() {
    const res = await this.settingProvider.getLoginSetting();
    return {
      statusCode: 200,
      data: res,
    };
  }
  @Get('adminLayout')
  async getAdminLayoutSetting() {
    const res = await this.settingProvider.getAdminLayoutSetting();
    return {
      statusCode: 200,
      data: res,
    };
  }
  @Put('adminLayout')
  async updateAdminLayoutSetting(@Body() body: AdminLayoutSetting) {
    if (config?.demo == true || config?.demo == 'true') {
      return {
        statusCode: 401,
        message: '演示站禁止修改定制化设置！',
      };
    }
    const res = await this.settingProvider.updateAdminLayoutSetting(body);
    this.isrProvider.activeAll('更新 admin layout 设置');
    return {
      statusCode: 200,
      data: res,
    };
  }

  @Get('adminTheme')
  async getAdminThemeSetting() {
    const res = await this.settingProvider.getAdminThemeSetting();
    return {
      statusCode: 200,
      data: res,
    };
  }

  @Put('adminTheme')
  async updateAdminThemeSetting(@Body() body: AdminThemeSetting) {
    if (config?.demo == true || config?.demo == 'true') {
      return {
        statusCode: 401,
        message: '演示站禁止修改定制化设置！',
      };
    }
    const res = await this.settingProvider.updateAdminThemeSetting(body);
    await this.isrProvider.activeAll('更新 admin theme 设置');
    return {
      statusCode: 200,
      data: res,
    };
  }

  @Post('adminTheme/reset')
  async resetAdminThemeToDefault() {
    if (config?.demo == true || config?.demo == 'true') {
      return {
        statusCode: 401,
        message: '演示站禁止修改此项！',
      };
    }
    await this.settingProvider.updateAdminThemeSetting(defaultAdminThemeSetting);
    await this.isrProvider.activeAll('恢复默认后台主题色设置触发增量渲染！');
    return {
      statusCode: 200,
      data: defaultAdminThemeSetting,
      message: '恢复默认后台主题色设置成功！',
    };
  }

  @Get('search')
  async getSearchSetting() {
    const res = await this.settingProvider.getAdminSearchSetting();
    return {
      statusCode: 200,
      data: res,
    };
  }

  @Put('search')
  async updateSearchSetting(@Body() body: unknown) {
    if (config?.demo == true || config?.demo == 'true') {
      return {
        statusCode: 401,
        message: 'Demo site forbids modifying this setting',
      };
    }
    const previous = await this.settingProvider.getSearchSetting();
    const res = await this.settingProvider.updateSearchSetting(body);
    if (this.searchIndexProvider) {
      const normalizedPrevUrl = String(previous.baseUrl || '').trim().replace(/\/+$/, '').toLowerCase();
      const normalizedNextUrl = String(res.baseUrl || '').trim().replace(/\/+$/, '').toLowerCase();
      const profileChanged =
        normalizedPrevUrl !== normalizedNextUrl || previous.model !== res.model;

      if (res.dimensions !== previous.dimensions) {
        await this.searchIndexProvider.syncVectorDimensions(res.dimensions);
      } else if (profileChanged) {
        await this.searchIndexProvider.invalidateEmbeddingsForModelChange();
      }
      if (res.semanticEnabled !== previous.semanticEnabled) {
        await this.searchIndexProvider.invalidateRelatedArticlesCache?.();
      }
      if (res.semanticEnabled) {
        this.searchIndexProvider.scheduleEmbeddingBackfill('search setting updated');
      }
    }
    return {
      statusCode: 200,
      data: res,
    };
  }

  @Post('adminLayout/reset')
  async resetAdminLayoutToDefault() {
    if (config?.demo == true || config?.demo == 'true') {
      return {
        statusCode: 401,
        message: '演示站禁止修改此项！',
      };
    }
    await this.settingProvider.updateAdminLayoutSetting(defaultAdminLayoutSetting);
    await this.isrProvider.activeAll('恢复默认后台布局设置触发增量渲染！');
    return {
      statusCode: 200,
      data: '恢复默认后台布局设置成功！',
    };
  }
}
