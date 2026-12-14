import {
  CallHandler,
  ExecutionContext,
  HttpException,
  Injectable,
  NestInterceptor,
  Optional,
} from '@nestjs/common';
import { Observable, throwError } from 'rxjs';
import { catchError, tap } from 'rxjs/operators';
import { LogProvider } from 'src/provider/log/log.provider';
import { getRequestIp } from 'src/provider/log/utils';
import { normalizeRouteKey } from 'src/types/access/tokenScopes';

const AUDITED_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

const extractRequestTarget = (req: any): string | undefined => {
  const candidates = [
    req?.params?.id,
    req?.params?.name,
    req?.params?.sign,
    req?.params?.type,
    req?.query?.id,
    req?.body?.id,
    Array.isArray(req?.body?.ids) && req.body.ids.length ? req.body.ids.join(',') : undefined,
    req?.body?.title,
    req?.body?.name,
    req?.body?.pathname,
  ];
  for (const candidate of candidates) {
    if (candidate !== undefined && candidate !== null && String(candidate).trim() !== '') {
      return String(candidate).trim().slice(0, 128);
    }
  }
  return undefined;
};

const extractResponseTarget = (body: unknown): string | undefined => {
  if (!body || typeof body !== 'object') {
    return undefined;
  }
  const data = (body as any).data;
  if (data && typeof data === 'object') {
    const candidate = data.id ?? data._id ?? data.name;
    if (candidate !== undefined && candidate !== null && String(candidate).trim() !== '') {
      return String(candidate).trim().slice(0, 128);
    }
  }
  return undefined;
};

@Injectable()
export class ApiTokenAuditInterceptor implements NestInterceptor {
  constructor(@Optional() private readonly logProvider?: LogProvider) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http' || !this.logProvider) {
      return next.handle();
    }

    const http = context.switchToHttp();
    const req = http.getRequest();
    const res = http.getResponse();
    const user = req?.user;
    if (!user || user.tokenType !== 'api') {
      return next.handle();
    }

    const method = String(req?.method || '').toUpperCase();
    if (!AUDITED_METHODS.has(method)) {
      return next.handle();
    }

    const routePath = typeof req?.route?.path === 'string' ? req.route.path : '';
    const rawPath = String(req?.path || req?.originalUrl || req?.url || routePath || '').split(
      '?',
    )[0];
    const routeKey = routePath ? normalizeRouteKey(method, routePath) : undefined;
    const tokenName = String(user.tokenName || user.name || 'unknown');
    const scopes = Array.isArray(user.scopes) ? [...user.scopes] : undefined;
    const ip = getRequestIp(req) || undefined;
    const requestTarget = extractRequestTarget(req);

    const recordAudit = (entry: {
      statusCode: number;
      success: boolean;
      target?: string;
      error?: string;
    }) => {
      try {
        this.logProvider?.logApiTokenAction({
          tokenName,
          method,
          path: rawPath,
          routeKey,
          target: entry.target,
          statusCode: entry.statusCode,
          success: entry.success,
          ip,
          error: entry.error,
          scopes,
        });
      } catch {
        // Audit logging failures must not break request handling.
      }
    };

    return next.handle().pipe(
      tap((body) => {
        const bodyStatus =
          body && typeof body === 'object' && typeof (body as any).statusCode === 'number'
            ? Number((body as any).statusCode)
            : undefined;
        const responseStatus = typeof res?.statusCode === 'number' ? res.statusCode : 200;
        const statusCode = bodyStatus ?? responseStatus;
        const success = statusCode >= 200 && statusCode < 400;
        const error =
          !success && body && typeof body === 'object' && typeof (body as any).message === 'string'
            ? (body as any).message
            : undefined;
        recordAudit({
          statusCode,
          success,
          target: requestTarget || extractResponseTarget(body),
          error,
        });
      }),
      catchError((error) => {
        const statusCode =
          error instanceof HttpException
            ? error.getStatus()
            : typeof error?.status === 'number'
              ? error.status
              : 500;
        recordAudit({
          statusCode,
          success: false,
          target: requestTarget,
          error: error?.message || 'Request failed',
        });
        return throwError(() => error);
      }),
    );
  }
}
