import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { AdminGuard } from 'src/provider/auth/auth.guard';
import { ReactionProvider } from 'src/provider/reaction/reaction.provider';
import { ApiToken } from 'src/provider/swagger/token';

@ApiTags('welcome-insights')
@ApiToken
@UseGuards(...AdminGuard)
@Controller('/api/admin/welcome')
export class WelcomeInsightsController {
  constructor(private readonly reactionProvider: ReactionProvider) {}

  private normalizePositiveInt(value: unknown, fallback: number, max: number): number {
    const parsed = parseInt(String(value ?? ''), 10);
    if (Number.isNaN(parsed) || parsed <= 0) {
      return fallback;
    }
    return Math.min(parsed, max);
  }

  @Get('/insights')
  async getInsights(@Query('days') days = '7', @Query('limit') limit = '5') {
    const normalizedDays = this.normalizePositiveInt(days, 7, 90);
    const normalizedLimit = this.normalizePositiveInt(limit, 5, 20);
    const data = await this.reactionProvider.getWelcomeInsights(normalizedDays, normalizedLimit);
    return {
      statusCode: 200,
      data,
    };
  }
}
