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
        viewer: Number(todayData.viewer || 0) + viewerDelta,
        visited: Number(todayData.visited || 0) + visitedDelta,
        lastVisitedTime,
      };
      const result = await this.visitModel.updateOne(
        { date: today, pathname },
        {
          viewer: payload.viewer,
          visited: payload.visited,
          lastVisitedTime,
        },
      );
      await this.structuredDataService.upsertVisit(payload);
      return result;
    } else {
      const lastData = await this.getLastData(pathname);
      const lastVisit = Number(lastData?.visited || 0);
      const lastViewer = Number(lastData?.viewer || 0);
      const createdData = new this.visitModel({
        date: today,
        viewer: lastViewer + viewerDelta,
        visited: lastVisit + visitedDelta,
        pathname: pathname,
        lastVisitedTime,
      });
      const saved = await createdData.save();
      await this.structuredDataService.upsertVisit(saved.toObject());
      return saved;
    }
  }

  async rewriteToday(pathname: string, viewer: number, visited: number) {
    const today = dayjs().format('YYYY-MM-DD');
    const todayData = await this.findByDateAndPath(today, pathname);
    if (todayData) {
      const payload = {
        ...(todayData?._doc || todayData),
        viewer,
        visited,
      };
      await this.visitModel.updateOne({ date: today, pathname }, { viewer, visited });
      await this.structuredDataService.upsertVisit(payload);
    } else {
      const created = await this.visitModel.create({
        date: today,
        viewer,
        visited,
        pathname,
      });
      await this.structuredDataService.upsertVisit(created.toObject ? created.toObject() : created);
    }
  }

  async getLastData(pathname: string) {
    const pgVisit = await this.structuredDataService.getLastVisitByPath(pathname);
    if (pgVisit || this.structuredDataService.isInitialized()) {
      return pgVisit as any;
    }
    const lastData = await this.visitModel.find({ pathname }).sort({ date: -1 }).limit(1);
    if (lastData && lastData.length > 0) {
      return lastData[0];
    }
    return null;
  }

  async getAll(): Promise<Visit[]> {
    const visits = await this.structuredDataService.listVisits();
    if (visits.length || this.structuredDataService.isInitialized()) {
      return visits as any;
    }
    return this.visitModel.find({}).exec();
  }

  async findByDateAndPath(date: string, pathname: string): Promise<Visit> {
    const visit = await this.structuredDataService.getVisitByDateAndPath(date, pathname);
    if (visit || this.structuredDataService.isInitialized()) {
      return visit as any;
    }
    return this.visitModel.findOne({ date, pathname }).exec();
  }

  async getByArticleId(id: number | string) {
    const pathname = id == 0 ? `/about` : `/post/${id}`;
    const latest = await this.structuredDataService.getLastVisitByPath(pathname);
    if (latest || this.structuredDataService.isInitialized()) {
      return latest as any;
    }
    const result = await this.visitModel
      .find({
        pathname,
      })
      .sort({ date: -1 })
      .limit(1);
    if (result && result.length) {
      return result[0];
    }
    return null;
  }

  async getLastVisitItem() {
    const latest = await this.structuredDataService.getLastVisitItem();
    if (latest || this.structuredDataService.isInitialized()) {
      return latest as any;
    }
    const result = await this.visitModel
      .find({
        lastVisitedTime: { $exists: true },
      })
      .sort({ lastVisitedTime: -1 })
      .limit(1);
    if (result && result.length) {
      return result[0];
    }
    return null;
  }

  async import(data: Visit[]) {
    for (const each of data) {
      const oldData = await this.findByDateAndPath(each.date, each.pathname);
      if (oldData) {
        await this.visitModel.updateOne(this.getVisitUpdateFilter(oldData), each);
      } else {
        const newData = new this.visitModel(each);
        await newData.save();
      }
      await this.structuredDataService.upsertVisit({
        ...(oldData?.toObject?.() || each),
        ...each,
      });
    }
  }
}
