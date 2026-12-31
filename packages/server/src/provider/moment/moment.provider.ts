import { Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { CreateMomentDto, SearchMomentOption, UpdateMomentDto } from 'src/types/moment.dto';
import type { Moment } from 'src/types/models';
import { StructuredDataService } from 'src/storage/structured-data.service';

export type MomentView = 'admin' | 'public';

@Injectable()
export class MomentProvider {
  constructor(private readonly structuredDataService: StructuredDataService) {}

  private projectMomentForView(moment: any, view: MomentView) {
    if (!moment) {
      return moment;
    }
    const payload = { ...moment };
    delete payload._id;
    if (view === 'public') {
      delete payload.deleted;
    }
    return payload;
  }

  async create(createMomentDto: CreateMomentDto): Promise<Moment> {
    const newId = await this.getNewId();
    const now = new Date();
    const payload = {
      _id: randomUUID(),
      ...createMomentDto,
      id: newId,
      deleted: false,
      createdAt: createMomentDto.createdAt || now,
      updatedAt: now,
    };
    await this.structuredDataService.upsertMoment(payload);
    return this.projectMomentForView(payload, 'admin') as any;
  }

  async getByOption(
    option: SearchMomentOption,
    isPublic: boolean,
  ): Promise<{ moments: Moment[]; total: number }> {
    const pgResult = await this.structuredDataService.queryMoments(option);
    return {
      total: pgResult.total,
      moments: pgResult.moments.map((moment: any) =>
        this.projectMomentForView(moment, isPublic ? 'public' : 'admin'),
      ),
    } as any;
  }

  async getById(id: number, view: MomentView): Promise<Moment> {
    const pgMoment = await this.structuredDataService.getMomentById(id);
    if (!pgMoment) {
      throw new NotFoundException('动态不存在');
    }
    return this.projectMomentForView(pgMoment, view) as any;
  }

  async updateById(id: number, updateMomentDto: UpdateMomentDto): Promise<Moment> {
    const existing = await this.structuredDataService.getMomentById(id);
    if (!existing) {
      throw new NotFoundException('动态不存在');
    }
    const updatedMoment = {
      ...existing,
      ...updateMomentDto,
      id,
      deleted: false,
      updatedAt: new Date(),
    };
    await this.structuredDataService.upsertMoment(updatedMoment);
    return this.projectMomentForView(updatedMoment, 'admin') as any;
  }

  async deleteById(id: number): Promise<void> {
    const existing = await this.structuredDataService.getMomentById(id);
    if (!existing) {
      throw new NotFoundException('动态不存在');
    }
    await this.structuredDataService.upsertMoment({
      ...existing,
      deleted: true,
      updatedAt: new Date(),
    });
  }

  async getTotalNum(): Promise<number> {
    return await this.structuredDataService.getTotalMoments();
  }

  async searchByString(str: string): Promise<Moment[]> {
    const normalizedSearch = String(str || '').trim();
    if (!normalizedSearch) {
      return [];
    }
    const pgMoments = await this.structuredDataService.searchMoments(str);
    return pgMoments.map((moment: any) => this.projectMomentForView(moment, 'admin')) as any;
  }

  async getNewId(): Promise<number> {
    return await this.structuredDataService.nextMomentId();
  }
}
