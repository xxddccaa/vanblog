import { Body, Controller, Delete, Get, Optional, Param, Post, Put, Query, Req, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { CreateCategoryDto, UpdateCategoryDto, UpdateCategorySortDto } from 'src/types/category.dto';
import { AdminGuard } from 'src/provider/auth/auth.guard';
import { CategoryProvider } from 'src/provider/category/category.provider';
import { ISRProvider } from 'src/provider/isr/isr.provider';
import { SearchIndexProvider } from 'src/provider/search-index/search-index.provider';
import { config } from 'src/config';
import { ApiToken } from 'src/provider/swagger/token';
import { Request } from 'express';

@ApiTags('category')
@UseGuards(...AdminGuard)
@ApiToken
@Controller('/api/admin/category/')
export class CategoryController {
  constructor(
    private readonly categoryProvider: CategoryProvider,
    private readonly isrProvider: ISRProvider,
    @Optional() private readonly searchIndexProvider?: SearchIndexProvider,
  ) {}

  private isSuperAdminSession(req?: Request): boolean {
    const user = (req as any)?.user;
    return user?.id === 0 && user?.tokenType !== 'api';
  }

  private sanitizeArticlesForRequester(req: Request | undefined, articles: any) {
    if (this.isSuperAdminSession(req) || !Array.isArray(articles)) {
      return articles;
    }
    return articles.map((article: any) => {
      const base =
        typeof article?.toObject === 'function' ? article.toObject() : article?._doc || article;
      if (!base || typeof base !== 'object') {
        return base;
      }
      const { password: _password, ...rest } = base;
      return rest;
    });
  }

  @Get('/all')
  async getAllCategory(@Req() req: Request, @Query('detail') detail: string) {
    // Scoped API tokens share sub=0 with super admins, so exclude tokenType=api from credentialed category details.
    const allowDetail = detail == 'true' && this.isSuperAdminSession(req);
    const data = await this.categoryProvider.getAllCategories(allowDetail);
    return {
      statusCode: 200,
      data,
    };
  }

  @Get('/:name')
  async getCategoryByName(@Param('name') name: string, @Req() req?: Request) {
    const data = await this.categoryProvider.getArticlesByCategory(name, false);
    return {
      statusCode: 200,
      data: this.sanitizeArticlesForRequester(req, data),
    };
  }

  @Post()
  async createCategory(@Body() body: CreateCategoryDto) {
    if (config?.demo == true || config?.demo == 'true') {
      return {
        statusCode: 401,
        message: '演示站禁止修改此项！',
      };
    }
    const data = await this.categoryProvider.addOne(body.name);
    this.isrProvider.activeAll('创建分类触发增量渲染！');
    return {
      statusCode: 200,
      data,
    };
  }

  @Delete('/:name')
  async deleteCategory(@Param('name') name: string) {
    if (config?.demo == true || config?.demo == 'true') {
      return {
        statusCode: 401,
        message: '演示站禁止修改此项！',
      };
    }
    const data = await this.categoryProvider.deleteOne(name);
    this.isrProvider.activeAll('删除分类触发增量渲染！');
    if (this.searchIndexProvider) {
      void this.searchIndexProvider
        .syncPublicArticlesForMaskOrCategoryChange('category delete')
        .catch(() => undefined);
    }
    return {
      statusCode: 200,
      data,
    };
  }

  @Put('/:name')
  async updateCategoryByName(@Param('name') name: string, @Body() updateDto: UpdateCategoryDto) {
    if (config?.demo == true || config?.demo == 'true') {
      return {
        statusCode: 401,
        message: '演示站禁止修改此项！',
      };
    }
    const data = await this.categoryProvider.updateCategoryByName(name, updateDto);
    this.isrProvider.activeAll('更新分类触发增量渲染！');
    if (this.searchIndexProvider) {
      void this.searchIndexProvider
        .syncPublicArticlesForMaskOrCategoryChange('category update')
        .catch(() => undefined);
    }
    return {
      statusCode: 200,
      data,
    };
  }

  @Put()
  async updateCategoriesSort(@Body() updateDto: UpdateCategorySortDto) {
    if (config?.demo == true || config?.demo == 'true') {
      return {
        statusCode: 401,
        message: '演示站禁止修改此项！',
      };
    }
    const data = await this.categoryProvider.updateCategoriesSort(updateDto);
    this.isrProvider.activeAll('更新分类排序触发增量渲染！');
    return {
      statusCode: 200,
      data,
    };
  }

  @Post('/init-sort')
  async initializeCategoriesSort() {
    if (config?.demo == true || config?.demo == 'true') {
      return {
        statusCode: 401,
        message: '演示站禁止修改此项！',
      };
    }
    const data = await this.categoryProvider.initializeCategoriesSort();
    this.isrProvider.activeAll('初始化分类排序触发增量渲染！');
    return {
      statusCode: 200,
      data,
      message: '分类排序初始化成功！',
    };
  }
}
