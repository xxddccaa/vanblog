import { Injectable } from '@nestjs/common';
import { InjectModel } from 'src/storage/mongoose-compat';
import dayjs from 'dayjs';
import { Model } from 'src/storage/mongoose-compat';
import { createVisitDto } from 'src/types/visit.dto';
import { Visit } from 'src/scheme/visit.schema';
import { VisitDocument } from 'src/scheme/visit.schema';
import { StructuredDataService } from 'src/storage/structured-data.service';

@Injectable()
export class VisitProvider {
  constructor(
    @InjectModel('Visit') private visitModel: Model<VisitDocument>,
    private readonly structuredDataService: StructuredDataService,
  ) {}

  private getVisitUpdateFilter(visit: any) {
    if (visit?._id) {
      return { _id: visit._id };
    }
    return {
      pathname: visit?.pathname,
      date: visit?.date,
    };
  }

  async add(createViewerDto: createVisitDto): Promise<any> {
    const { isNew, pathname } = createViewerDto;
    return await this.addBatch({
      pathname,
      viewerDelta: 1,
      visitedDelta: isNew ? 1 : 0,
      date: dayjs().format('YYYY-MM-DD'),
      lastVisitedTime: new Date(),
    });
  }

  async addBatch(option: {
    pathname: string;
    viewerDelta: number;
    visitedDelta: number;
    date?: string;
    lastVisitedTime?: Date | string;
  }): Promise<any> {
    const viewerDelta = Math.max(0, Math.trunc(option.viewerDelta || 0));
    const visitedDelta = Math.max(0, Math.trunc(option.visitedDelta || 0));
    if (viewerDelta === 0 && visitedDelta === 0) {
      return null;
    }
    const { pathname } = option;
    const today = option.date || dayjs().format('YYYY-MM-DD');
    const lastVisitedTime = option.lastVisitedTime ? new Date(option.lastVisitedTime) : new Date();
    const todayData = await this.findByDateAndPath(today, pathname);
    if (todayData) {
      const payload = {
        ...(todayData?._doc || todayData),
        date: today,
        pathname,
        viewer: Number(todayData.viewer || 0) + viewerDelta,
        visited: Number(todayData.visited || 0) + visitedDelta,
        lastVisitedTime,
      };
      await this.structuredDataService.upsertVisit(payload);
      return payload;
    }
    const lastData = await this.getLastData(pathname);
    const lastVisit = Number(lastData?.visited || 0);
    const lastViewer = Number(lastData?.viewer || 0);
    const payload = {
      date: today,
      viewer: lastViewer + viewerDelta,
      visited: lastVisit + visitedDelta,
      pathname,
      lastVisitedTime,
      createdAt: new Date(),
    };
    await this.structuredDataService.upsertVisit(payload);
    return payload;
  }

  async rewriteToday(pathname: string, viewer: number, visited: number) {
    const today = dayjs().format('YYYY-MM-DD');
    const todayData = await this.findByDateAndPath(today, pathname);
    const payload = {
      ...(todayData?._doc || todayData || {}),
      date: today,
      pathname,
      viewer,
      visited,
      createdAt: todayData?.createdAt || new Date(),
    };
    await this.structuredDataService.upsertVisit(payload);
  }

  async getLastData(pathname: string) {
    const pgVisit = await this.structuredDataService.getLastVisitByPath(pathname);
    return (pgVisit as any) || null;
  }

  async getAll(): Promise<Visit[]> {
    const visits = await this.structuredDataService.listVisits();
    return (visits || []) as any;
  }

  async findByDateAndPath(date: string, pathname: string): Promise<Visit> {
    const visit = await this.structuredDataService.getVisitByDateAndPath(date, pathname);
    return (visit as any) || null;
  }

  async getByArticleId(id: number | string) {
    const pathname = id == 0 ? `/about` : `/post/${id}`;
    const latest = await this.structuredDataService.getLastVisitByPath(pathname);
    return (latest as any) || null;
  }

  async getLastVisitItem() {
    const latest = await this.structuredDataService.getLastVisitItem();
    return (latest as any) || null;
  }

  async import(data: Visit[]) {
    for (const each of data) {
      const oldData = await this.findByDateAndPath(each.date, each.pathname);
      await this.structuredDataService.upsertVisit({
        ...(oldData?.toObject?.() || oldData || each),
        ...each,
      });
    }
  }
}
