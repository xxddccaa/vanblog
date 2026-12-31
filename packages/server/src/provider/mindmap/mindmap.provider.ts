import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { MindMap } from 'src/types/models';
import { CreateMindMapDto, UpdateMindMapDto, SearchMindMapOption } from 'src/types/mindmap.dto';
import { StructuredDataService } from 'src/storage/structured-data.service';

export type MindMapView = 'admin' | 'public' | 'list';

@Injectable()
export class MindMapProvider {
  constructor(private readonly structuredDataService: StructuredDataService) {}

  private projectMindMapForView(mindMap: any, view: MindMapView) {
    if (!mindMap) {
      return mindMap;
    }
    const payload = { ...mindMap };
    if (view === 'list') {
      delete payload.content;
    }
    return payload;
  }

  async create(createMindMapDto: CreateMindMapDto): Promise<MindMap> {
    const now = new Date();
    const created = {
      ...createMindMapDto,
      _id: randomUUID(),
      viewer: 0,
      deleted: false,
      createdAt: now,
      updatedAt: now,
    };
    await this.structuredDataService.upsertMindMap(created);
    return created as any;
  }

  async getByOption(option: SearchMindMapOption): Promise<{ mindMaps: MindMap[]; total: number }> {
    const pgResult = await this.structuredDataService.queryMindMaps(option);
    return {
      total: pgResult.total,
      mindMaps: pgResult.mindMaps.map((mindMap: any) =>
        this.projectMindMapForView(mindMap, 'list'),
      ),
    } as any;
  }

  async findById(id: string, view: MindMapView = 'admin'): Promise<MindMap> {
    const mindMap = await this.structuredDataService.getMindMapById(id);
    return mindMap ? (this.projectMindMapForView(mindMap, view) as any) : (null as any);
  }

  async updateById(id: string, updateDto: UpdateMindMapDto): Promise<MindMap> {
    const existing = await this.structuredDataService.getMindMapById(id, true);
    if (!existing) {
      return null as any;
    }
    const updated = {
      ...existing,
      ...updateDto,
      _id: existing._id,
      updatedAt: new Date(),
    };
    await this.structuredDataService.upsertMindMap(updated);
    return updated as any;
  }

  async deleteById(id: string): Promise<MindMap> {
    const existing = await this.structuredDataService.getMindMapById(id, true);
    if (!existing) {
      return null as any;
    }
    const deleted = {
      ...existing,
      deleted: true,
      updatedAt: new Date(),
    };
    await this.structuredDataService.upsertMindMap(deleted);
    return deleted as any;
  }

  async searchByString(search: string): Promise<MindMap[]> {
    const normalizedSearch = String(search || '').trim();
    if (!normalizedSearch) {
      return [];
    }
    const pgResults = await this.structuredDataService.searchMindMaps(search);
    return pgResults.map((mindMap: any) => this.projectMindMapForView(mindMap, 'list')) as any;
  }

  async incrementViewer(id: string): Promise<void> {
    const existing = await this.structuredDataService.getMindMapById(id, true);
    if (!existing) {
      return;
    }
    await this.structuredDataService.upsertMindMap({
      ...existing,
      viewer: Number(existing.viewer || 0) + 1,
      updatedAt: new Date(),
    });
  }

  async getAllForBackup() {
    return await this.structuredDataService.listMindMaps(true);
  }

  async importMindMaps(mindMaps: MindMap[]) {
    const existingByTitle = new Map<string, any>();
    const existingList = await this.structuredDataService.listMindMaps(true);
    for (const item of existingList || []) {
      if (item?.title) {
        existingByTitle.set(item.title, item);
      }
    }

    for (const mindMap of (mindMaps || []) as any[]) {
      if (!mindMap?._id && !mindMap?.title) {
        continue;
      }

      const payload: any = { ...mindMap };
      delete payload.__v;
      if (!payload._id) {
        const matched = payload.title ? existingByTitle.get(payload.title) : null;
        payload._id = matched?._id || randomUUID();
      }
      await this.structuredDataService.upsertMindMap(payload);
    }
  }
}
