import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Param,
  Post,
  Put,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { AdminGuard } from 'src/provider/auth/auth.guard';
import { Request } from 'express';
import { PipelineProvider } from 'src/provider/pipeline/pipeline.provider';
import { CreatePipelineDto, UpdatePipelineDto } from 'src/types/pipeline.dto';
import { VanblogSystemEvents } from 'src/types/event';
import { ApiToken } from 'src/provider/swagger/token';

const isScopedNonFullApiToken = (req?: Request) => {
  const user: any = (req as any)?.user;
  if (user?.tokenType !== 'api') {
    return false;
  }
  const scopes: string[] = Array.isArray(user?.scopes) ? user.scopes : [];
  return !scopes.includes('admin:full');
};

@ApiTags('pipeline')
@UseGuards(...AdminGuard)
@ApiToken
@Controller('/api/admin/pipeline')
export class PipelineController {
  constructor(private readonly pipelineProvider: PipelineProvider) {}

  private normalizePositiveInt(value: string | number | undefined, fallback: number, max: number) {
    const parsed = parseInt(String(value ?? ''), 10);
    if (Number.isNaN(parsed) || parsed <= 0) {
      return fallback;
    }
    return Math.min(parsed, max);
  }

  @Get()
  async getAllPipelines(@Req() req: Request) {
    const pipelines = await this.pipelineProvider.getAll();
    return {
      statusCode: 200,
      data: pipelines,
    };
  }
  @Get('config')
  async getPipelineConfig(@Req() req: Request) {
    return {
      statusCode: 200,
      data: VanblogSystemEvents,
    };
  }
  @Get('/:id')
  async getPipelineById(@Param('id') idString: string) {
    const id = this.normalizePositiveInt(idString, 0, Number.MAX_SAFE_INTEGER);
    if (!id) {
      return {
        statusCode: 400,
        message: '流水线 ID 无效',
      };
    }
    const pipeline = await this.pipelineProvider.getPipelineById(id);
    return {
      statusCode: 200,
      data: pipeline,
    };
  }
  @Post()
  async createPipeline(@Body() createPipelineDto: CreatePipelineDto, @Req() req?: Request) {
    let payload: CreatePipelineDto = createPipelineDto;
    if (isScopedNonFullApiToken(req)) {
      if (createPipelineDto?.enabled === true) {
        throw new ForbiddenException(
          'Scoped API tokens can only create disabled pipeline drafts; enable it manually in admin',
        );
      }
      payload = {
        name: createPipelineDto?.name,
        description: createPipelineDto?.description,
        eventName: createPipelineDto?.eventName,
        script: createPipelineDto?.script,
        ...(Array.isArray(createPipelineDto?.deps) ? { deps: createPipelineDto.deps } : {}),
        enabled: false,
      };
    }
    const pipeline = await this.pipelineProvider.createPipeline(payload);
    return {
      statusCode: 200,
      data: pipeline,
    };
  }
  @Delete('/:id')
  async deletePipelineById(@Param('id') idString: string) {
    const id = this.normalizePositiveInt(idString, 0, Number.MAX_SAFE_INTEGER);
    if (!id) {
      return {
        statusCode: 400,
        message: '流水线 ID 无效',
      };
    }
    const pipeline = await this.pipelineProvider.deletePipelineById(id);
    return {
      statusCode: 200,
      data: pipeline,
    };
  }
  @Put('/:id')
  async updatePipelineById(
    @Param('id') idString: string,
    @Body() updatePipelineDto: UpdatePipelineDto,
    @Req() req?: Request,
  ) {
    const id = this.normalizePositiveInt(idString, 0, Number.MAX_SAFE_INTEGER);
    if (!id) {
      return {
        statusCode: 400,
        message: '流水线 ID 无效',
      };
    }
    if (isScopedNonFullApiToken(req)) {
      if (updatePipelineDto?.enabled === true) {
        throw new ForbiddenException(
          'Scoped API tokens cannot enable pipelines; enable it manually in admin',
        );
      }
      const existing = await this.pipelineProvider.getPipelineById(id);
      if (!existing) {
        return {
          statusCode: 404,
          message: 'Pipeline not found',
        };
      }
      if (existing.enabled) {
        throw new ForbiddenException(
          'Scoped API tokens cannot modify an enabled pipeline; disable it first in admin',
        );
      }
      const safeDraftUpdate: UpdatePipelineDto = {
        enabled: false,
      };
      if (updatePipelineDto?.name !== undefined) safeDraftUpdate.name = updatePipelineDto.name;
      if (updatePipelineDto?.description !== undefined) {
        safeDraftUpdate.description = updatePipelineDto.description;
      }
      if (updatePipelineDto?.eventName !== undefined) {
        safeDraftUpdate.eventName = updatePipelineDto.eventName;
      }
      if (updatePipelineDto?.script !== undefined) {
        safeDraftUpdate.script = updatePipelineDto.script;
      }
      if (Array.isArray(updatePipelineDto?.deps)) {
        safeDraftUpdate.deps = updatePipelineDto.deps;
      }
      const pipeline = await this.pipelineProvider.updatePipelineById(id, safeDraftUpdate);
      return {
        statusCode: 200,
        data: pipeline,
      };
    }
    const pipeline = await this.pipelineProvider.updatePipelineById(id, updatePipelineDto);
    return {
      statusCode: 200,
      data: pipeline,
    };
  }
  @Post('/trigger/:id')
  async triggerPipelineById(@Param('id') idString: string, @Body() triggerDto: { input?: any }) {
    const id = this.normalizePositiveInt(idString, 0, Number.MAX_SAFE_INTEGER);
    if (!id) {
      return {
        statusCode: 400,
        message: '流水线 ID 无效',
      };
    }
    const result = await this.pipelineProvider.triggerById(id, triggerDto.input);
    return {
      statusCode: 200,
      data: result,
    };
  }
}
