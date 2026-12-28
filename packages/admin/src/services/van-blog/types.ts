import type { RequestOptions } from '@/services/request';

export type ApiRequestOptions = Omit<RequestOptions, 'method' | 'data'>;

export interface ApiResponse<T = any> {
  statusCode?: number;
  data?: T;
  message?: string;
  [key: string]: any;
}

export type IdParam = string | number;

export type QueryParams = Record<string, any>;

export type RequestPayload = Record<string, any>;

export interface PaginationParams extends QueryParams {
  page?: number;
  pageSize?: number;
}

export interface LogFilters {
  tokenName?: string;
  method?: string;
}

export type { CommentBatchAction } from './comment';
