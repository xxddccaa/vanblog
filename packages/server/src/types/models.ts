import type { AboutDto } from './about.dto';
import type { Permission } from './access/access';
import type { CategoryType } from './category.dto';
import type { ContentFormat } from './content-format';
import type { CustomType } from './custom';
import type { VanblogEventType } from './event';
import type { LinkItem } from './link.dto';
import type { MenuItem } from './menu.dto';
import type { RewardItem } from './reward.dto';
import type { SettingType, SettingValue, StaticType, StorageType } from './setting.dto';
import type { SiteInfo } from './site.dto';
import type { SocialItem } from './social.dto';

export type UserType = 'admin' | 'collaborator';

export interface Article {
  _id?: string;
  id: number;
  title: string;
  content: string;
  contentFormat: ContentFormat;
  tags: string[];
  top: number;
  category: string;
  categories: string[];
  hidden: boolean;
  author: string;
  pathname: string;
  private: boolean;
  password: string;
  deleted: boolean;
  viewer: number;
  visited: number;
  copyright?: string;
  coverImage?: string | null;
  summary?: string | null;
  lastVisitedTime: Date;
  createdAt: Date;
  updatedAt: Date;
}

export interface Category {
  _id?: string;
  id: number;
  name: string;
  type: CategoryType;
  private: boolean;
  password: string;
  sort: number;
  meta?: object;
}

export interface CustomPage {
  _id?: string;
  name: string;
  path: string;
  type: CustomType;
  html: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface Document {
  _id?: string;
  id: number;
  title: string;
  content: string;
  author: string;
  parent_id: number | null;
  library_id: number | null;
  type: string;
  path: number[];
  sort_order: number;
  deleted: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface Draft {
  _id?: string;
  id: number;
  title: string;
  content: string;
  contentFormat: ContentFormat;
  tags: string[];
  author: string;
  category: string;
  deleted: boolean;
  scheduledAt?: Date | null;
  scheduledOptions?: Record<string, any> | null;
  scheduleError?: string | null;
  coverImage?: string | null;
  summary?: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface Icon {
  _id?: string;
  name: string;
  type: 'preset' | 'custom';
  usage: 'nav' | 'social';
  iconUrl: string;
  iconUrlDark?: string;
  presetIconType?: string;
  description?: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface Meta {
  _id?: string;
  links: LinkItem[];
  socials: SocialItem[];
  menus: MenuItem[];
  rewards: RewardItem[];
  about: AboutDto;
  siteInfo: SiteInfo;
  viewer: number;
  visited: number;
  categories: string[];
  totalWordCount: number;
}

export interface MindMap {
  _id?: string;
  title: string;
  content: string;
  author: string;
  description: string;
  viewer: number;
  deleted: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface Moment {
  _id?: string;
  id: number;
  content: string;
  deleted: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface NavCategory {
  _id?: string;
  name: string;
  description: string;
  sort: number;
  hide: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface NavTool {
  _id?: string;
  name: string;
  url: string;
  logo: string;
  categoryId: string;
  description: string;
  sort: number;
  hide: boolean;
  useCustomIcon: boolean;
  customIcon: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface Pipeline {
  _id?: string;
  id: number;
  name: string;
  eventType: VanblogEventType;
  description: string;
  enabled: boolean;
  deps: string[];
  createdAt: Date;
  updatedAt: Date;
  eventName: string;
  script: string;
  deleted: boolean;
}

export interface Setting {
  _id?: string;
  type: SettingType;
  value: SettingValue;
  createdAt?: Date;
  updatedAt?: Date;
}

export interface Static {
  _id?: string;
  staticType: StaticType;
  storageType: StorageType;
  fileType: string;
  realPath: string;
  meta: any;
  name: string;
  sign: string;
  updatedAt: Date;
}

export interface Tag {
  _id?: string;
  name: string;
  articleCount: number;
  articleIds: number[];
  createdAt: Date;
  updatedAt: Date;
}

export interface Token {
  _id?: string;
  userId: number;
  token: string;
  name?: string;
  expiresIn: number;
  createdAt: Date;
  disabled: boolean;
  scopes?: string[];
  lastUsedAt?: Date;
}

export interface User {
  _id?: string;
  id: number;
  name: string;
  password: string;
  createdAt: Date;
  type: UserType;
  nickname?: string;
  permissions?: Permission[];
  salt: string;
}

export interface Viewer {
  _id?: string;
  visited: number;
  viewer: number;
  date: string;
  createdAt: Date;
}

export interface Visit {
  _id?: string;
  visited: number;
  viewer: number;
  date: string;
  pathname: string;
  lastVisitedTime: Date;
  createdAt: Date;
}
