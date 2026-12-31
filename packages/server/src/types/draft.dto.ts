import { ContentFormat } from './content-format';
import { SortOrder } from './sort';

export class PublishDraftDto {
  hidden?: boolean;
  pathname?: string;
  private?: boolean;
  password?: string;
  copyright?: string;
  top?: number;
  coverImage?: string | null;
  summary?: string | null;
}
export class ScheduleDraftDto extends PublishDraftDto {
  scheduledAt: string | Date | null;
}
export class CreateDraftDto {
  title: string;
  content?: string;
  contentFormat?: ContentFormat;
  tags?: string[];
  category: string;
  author?: string;
  draft?: string;
  scheduledAt?: string | Date | null;
  scheduledOptions?: PublishDraftDto | null;
  coverImage?: string | null;
  summary?: string | null;
}
export class UpdateDraftDto {
  title?: string;
  content?: string;
  contentFormat?: ContentFormat;
  tags?: string[];
  category?: string;
  deleted?: boolean;
  author?: string;
  draft?: string;
  scheduledAt?: string | Date | null;
  scheduledOptions?: PublishDraftDto | null;
  scheduleError?: string | null;
  coverImage?: string | null;
  summary?: string | null;
  expectedUpdatedAt?: string | Date;
}
export class SearchDraftOption {
  page: number;
  pageSize: number;
  category?: string;
  tags?: string;
  title?: string;
  sortCreatedAt?: SortOrder;
  startTime?: string;
  endTime?: string;
  toListView?: boolean;
  contentFormat?: ContentFormat;
  scheduled?: boolean;
}

export class BatchUpdateDraftsDto {
  ids: number[];
  category?: string;
  tags?: string[];
  tagsMode?: 'replace' | 'add' | 'remove';
}
