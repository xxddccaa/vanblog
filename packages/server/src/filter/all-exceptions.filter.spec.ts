import {
  BadRequestException,
  Controller,
  Get,
  HttpException,
  HttpStatus,
  Logger,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import {
  AllExceptionsFilter,
  INTERNAL_SERVER_ERROR_MESSAGE,
  redactConnectionSecrets,
} from './all-exceptions.filter';
import {
  createRequestIdMiddleware,
  REQUEST_ID_HEADER,
  RequestIdMiddleware,
  resolveRequestId,
} from '../middleware/request-id.middleware';

@Controller('test-errors')
class TestErrorController {
  @Get('ok')
  ok() {
    return { statusCode: 200, data: 'ok' };
  }

  @Get('unauthorized')
  unauthorized() {
    throw new UnauthorizedException();
  }

  @Get('pg-error')
  pgError() {
    const err = new Error(
      'password authentication failed for user "postgres" on postgresql://postgres:supersecret@postgres:5432/vanblog',
    ) as Error & { code?: string; detail?: string; schema?: string };
    err.code = '28P01';
    err.detail = 'Connection matched pg_hba.conf line 95';
    err.schema = 'public';
    throw err;
  }
}

describe('RequestIdMiddleware and AllExceptionsFilter', () => {
  const createHost = (overrides: {
    method?: string;
    url?: string;
    originalUrl?: string;
    headers?: Record<string, string | string[] | undefined>;
    requestId?: string;
    headersSent?: boolean;
  } = {}) => {
    const responseHeaders: Record<string, string> = {};
    const status = jest.fn().mockReturnThis();
    const json = jest.fn().mockReturnThis();
    const setHeader = jest.fn((key: string, value: string) => {
      responseHeaders[key.toLowerCase()] = value;
    });

    const req = {
      method: overrides.method ?? 'GET',
      url: overrides.url ?? '/api/test',
      originalUrl: overrides.originalUrl ?? overrides.url ?? '/api/test',
      headers: { ...(overrides.headers ?? {}) },
      requestId: overrides.requestId,
    };

    const res = {
      headersSent: overrides.headersSent ?? false,
      setHeader,
      status,
      json,
    };

    const host = {
      getType: () => 'http',
      switchToHttp: () => ({
        getRequest: () => req,
        getResponse: () => res,
      }),
    } as any;

    return { req, res, host, responseHeaders, status, json, setHeader };
  };

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('RequestIdMiddleware', () => {
    it('passes through a valid inbound x-request-id header', () => {
      const middleware = new RequestIdMiddleware();
      const { req, res, responseHeaders } = createHost({
        headers: { [REQUEST_ID_HEADER]: '  req_trace-123.abc  ' },
      });
      const next = jest.fn();

      middleware.use(req as any, res as any, next);

      expect(next).toHaveBeenCalledTimes(1);
      expect(req.requestId).toBe('req_trace-123.abc');
      expect(req.headers[REQUEST_ID_HEADER]).toBe('req_trace-123.abc');
      expect(responseHeaders[REQUEST_ID_HEADER]).toBe('req_trace-123.abc');
    });

    it('generates a new UUID when inbound x-request-id is missing or invalid', () => {
      const uuidPattern =
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

      expect(resolveRequestId(undefined)).toMatch(uuidPattern);
      expect(resolveRequestId('')).toMatch(uuidPattern);
      expect(resolveRequestId('   ')).toMatch(uuidPattern);
      expect(resolveRequestId('bad\r\nX-Injected: 1')).toMatch(uuidPattern);
      expect(resolveRequestId('invalid id with spaces')).toMatch(uuidPattern);
      expect(resolveRequestId('a'.repeat(129))).toMatch(uuidPattern);
    });

    it('is idempotent when applied both at Express and Nest middleware layers', () => {
      const expressMiddleware = createRequestIdMiddleware();
      const nestMiddleware = new RequestIdMiddleware();
      const { req, res, responseHeaders } = createHost();
      const next = jest.fn();

      expressMiddleware(req as any, res as any, next);
      const firstId = req.requestId;
      nestMiddleware.use(req as any, res as any, next);

      expect(firstId).toBeTruthy();
      expect(req.requestId).toBe(firstId);
      expect(responseHeaders[REQUEST_ID_HEADER]).toBe(firstId);
      expect(next).toHaveBeenCalledTimes(2);
    });
  });

  describe('AllExceptionsFilter', () => {
    it('preserves standard HttpException response shape and logs a warning with requestId', () => {
      const warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      const errorSpy = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
      const filter = new AllExceptionsFilter();
      const { host, status, json, responseHeaders } = createHost({
        method: 'POST',
        originalUrl: '/api/admin/auth/login?debug=1',
        headers: { [REQUEST_ID_HEADER]: 'req-auth-401' },
      });

      filter.catch(new UnauthorizedException(), host);

      expect(responseHeaders[REQUEST_ID_HEADER]).toBe('req-auth-401');
      expect(status).toHaveBeenCalledWith(401);
      expect(json).toHaveBeenCalledWith({
        statusCode: 401,
        message: 'Unauthorized',
      });
      expect(errorSpy).not.toHaveBeenCalled();
      expect(warnSpy).toHaveBeenCalledTimes(1);
      const logged = JSON.parse(warnSpy.mock.calls[0][0] as string);
      expect(logged).toMatchObject({
        requestId: 'req-auth-401',
        method: 'POST',
        path: '/api/admin/auth/login',
        statusCode: 401,
        errorName: 'UnauthorizedException',
      });
    });

    it('preserves string and custom-object HttpException payloads for backwards compatibility', () => {
      jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      const filter = new AllExceptionsFilter();

      const stringCase = createHost({ headers: { [REQUEST_ID_HEADER]: 'req-str-400' } });
      filter.catch(new HttpException('Invalid payload', HttpStatus.BAD_REQUEST), stringCase.host);
      expect(stringCase.status).toHaveBeenCalledWith(400);
      expect(stringCase.json).toHaveBeenCalledWith({
        statusCode: 400,
        message: 'Invalid payload',
      });

      const objectCase = createHost({ headers: { [REQUEST_ID_HEADER]: 'req-obj-429' } });
      filter.catch(
        new HttpException(
          { statusCode: 429, message: 'Too many requests', retryAfter: 60 },
          HttpStatus.TOO_MANY_REQUESTS,
        ),
        objectCase.host,
      );
      expect(objectCase.status).toHaveBeenCalledWith(429);
      expect(objectCase.json).toHaveBeenCalledWith({
        statusCode: 429,
        message: 'Too many requests',
        retryAfter: 60,
      });

      const badReqCase = createHost({ headers: { [REQUEST_ID_HEADER]: 'req-bad-400' } });
      filter.catch(new BadRequestException('Invalid article id'), badReqCase.host);
      expect(badReqCase.status).toHaveBeenCalledWith(400);
      expect(badReqCase.json).toHaveBeenCalledWith({
        statusCode: 400,
        message: 'Invalid article id',
        error: 'Bad Request',
      });
    });

    it('preserves safe business 5xx HttpException messages while blocking PG/stack leaks', () => {
      jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
      const filter = new AllExceptionsFilter();

      const safe503 = createHost({ headers: { [REQUEST_ID_HEADER]: 'req-safe-503' } });
      filter.catch(
        new ServiceUnavailableException('Public output is temporarily unavailable'),
        safe503.host,
      );
      expect(safe503.status).toHaveBeenCalledWith(503);
      expect(safe503.json).toHaveBeenCalledWith({
        statusCode: 503,
        message: 'Public output is temporarily unavailable',
        error: 'Service Unavailable',
      });

      const leaky500 = createHost({ headers: { [REQUEST_ID_HEADER]: 'req-leak-500' } });
      filter.catch(
        new HttpException(
          {
            statusCode: 500,
            message: 'connect ECONNREFUSED 172.18.0.2:5432 postgresql://postgres:secret@postgres:5432/vanblog',
            stack: 'Error: boom\n    at Pool.query (/app/pg.js:12:3)',
            detail: 'pg_hba.conf',
          },
          HttpStatus.INTERNAL_SERVER_ERROR,
        ),
        leaky500.host,
      );
      expect(leaky500.status).toHaveBeenCalledWith(500);
      const sentBody = leaky500.json.mock.calls[0][0];
      expect(sentBody).toEqual({
        statusCode: 500,
        message: INTERNAL_SERVER_ERROR_MESSAGE,
      });
      expect(JSON.stringify(sentBody)).not.toContain('ECONNREFUSED');
      expect(JSON.stringify(sentBody)).not.toContain('postgres');
      expect(JSON.stringify(sentBody)).not.toContain('stack');
      expect(JSON.stringify(sentBody)).not.toContain('pg_hba');
    });

    it('masks unhandled PG/system errors with generic 500 response and redacts credentials in logs', () => {
      const errorSpy = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
      const filter = new AllExceptionsFilter();
      const { host, status, json, responseHeaders } = createHost({
        method: 'GET',
        originalUrl: '/api/public/articles?token=should-not-log',
        headers: { [REQUEST_ID_HEADER]: 'req-pg-500' },
      });

      const pgError = new Error(
        'connect ECONNREFUSED postgresql://postgres:my-secret-pw@postgres:5432/vanblog',
      ) as Error & { code?: string; detail?: string; table?: string };
      pgError.code = 'ECONNREFUSED';
      pgError.detail = 'Key (id)=(1) already exists';
      pgError.table = 'articles';

      filter.catch(pgError, host);

      expect(responseHeaders[REQUEST_ID_HEADER]).toBe('req-pg-500');
      expect(status).toHaveBeenCalledWith(500);
      expect(json).toHaveBeenCalledWith({
        statusCode: 500,
        message: INTERNAL_SERVER_ERROR_MESSAGE,
      });

      expect(errorSpy).toHaveBeenCalledTimes(1);
      const [loggedJson, loggedStack] = errorSpy.mock.calls[0];
      const parsed = JSON.parse(loggedJson as string);
      expect(parsed).toMatchObject({
        requestId: 'req-pg-500',
        method: 'GET',
        path: '/api/public/articles',
        statusCode: 500,
        errorName: 'Error',
        errorCode: 'ECONNREFUSED',
      });
      expect(parsed.errorMessage).toContain('postgresql://***@postgres:5432/vanblog');
      expect(parsed.errorMessage).not.toContain('my-secret-pw');
      expect(String(loggedStack)).not.toContain('my-secret-pw');
    });

    it('does not write to response when headers have already been sent', () => {
      jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
      const filter = new AllExceptionsFilter();
      const { host, status, json, setHeader } = createHost({ headersSent: true });

      filter.catch(new Error('late failure'), host);

      expect(setHeader).not.toHaveBeenCalled();
      expect(status).not.toHaveBeenCalled();
      expect(json).not.toHaveBeenCalled();
    });

    it('redacts connection credentials from postgres and redis URLs', () => {
      expect(
        redactConnectionSecrets('failed: postgresql://admin:p@ss@db:5432/app'),
      ).toBe('failed: postgresql://***@db:5432/app');
      expect(redactConnectionSecrets('redis://default:topsecret@redis:6379/0')).toBe(
        'redis://***@redis:6379/0',
      );
    });
  });

  describe('HTTP integration', () => {
    it('attaches x-request-id to both normal and exception responses and prevents PG error leaks', async () => {
      jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);

      const moduleRef = await Test.createTestingModule({
        controllers: [TestErrorController],
        providers: [{ provide: APP_FILTER, useClass: AllExceptionsFilter }],
      }).compile();

      const app = moduleRef.createNestApplication();
      app.use(createRequestIdMiddleware());
      await app.init();

      try {
        const okRes = await request(app.getHttpServer())
          .get('/test-errors/ok')
          .set(REQUEST_ID_HEADER, 'client-req-001')
          .expect(200);
        expect(okRes.headers[REQUEST_ID_HEADER]).toBe('client-req-001');
        expect(okRes.body).toEqual({ statusCode: 200, data: 'ok' });

        const genRes = await request(app.getHttpServer())
          .get('/test-errors/ok')
          .set(REQUEST_ID_HEADER, 'invalid id with spaces')
          .expect(200);
        expect(genRes.headers[REQUEST_ID_HEADER]).toMatch(
          /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
        );

        const unauthRes = await request(app.getHttpServer())
          .get('/test-errors/unauthorized')
          .set(REQUEST_ID_HEADER, 'client-req-401')
          .expect(401);
        expect(unauthRes.headers[REQUEST_ID_HEADER]).toBe('client-req-401');
        expect(unauthRes.body).toEqual({
          statusCode: 401,
          message: 'Unauthorized',
        });

        const pgRes = await request(app.getHttpServer())
          .get('/test-errors/pg-error')
          .set(REQUEST_ID_HEADER, 'client-req-500')
          .expect(500);
        expect(pgRes.headers[REQUEST_ID_HEADER]).toBe('client-req-500');
        expect(pgRes.body).toEqual({
          statusCode: 500,
          message: INTERNAL_SERVER_ERROR_MESSAGE,
        });
        expect(JSON.stringify(pgRes.body)).not.toContain('supersecret');
        expect(JSON.stringify(pgRes.body)).not.toContain('postgresql://');
        expect(JSON.stringify(pgRes.body)).not.toContain('pg_hba');
      } finally {
        await app.close();
      }
    });

    it('preserves 4xx framework errors with safe generic messages and redacts Bearer, API keys, and SMTP URLs', () => {
      const errorSpy = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
      jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      const filter = new AllExceptionsFilter();

      const tooLarge = createHost({ headers: { [REQUEST_ID_HEADER]: 'req-413' } });
      const payloadErr = Object.assign(new Error('request entity too large'), {
        status: 413,
        type: 'entity.too.large',
      });
      filter.catch(payloadErr, tooLarge.host);
      expect(tooLarge.status).toHaveBeenCalledWith(413);
      expect(tooLarge.json).toHaveBeenCalledWith({
        statusCode: 413,
        message: 'Payload too large',
      });

      const badJson = createHost({ headers: { [REQUEST_ID_HEADER]: 'req-400' } });
      const syntaxErr = Object.assign(new SyntaxError('Unexpected token x at position 0'), {
        status: 400,
        type: 'entity.parse.failed',
      });
      filter.catch(syntaxErr, badJson.host);
      expect(badJson.status).toHaveBeenCalledWith(400);
      expect(badJson.json).toHaveBeenCalledWith({
        statusCode: 400,
        message: 'Invalid request body',
      });

      const secretErr = new Error(
        'Failed with Bearer supersecrettoken123 key=sk-abcdefghij1234 api_key=mysecretapikey123 via smtps://user:mailpass@smtp.example.com:465',
      );
      const secretHost = createHost({ headers: { [REQUEST_ID_HEADER]: 'req-500-sec' } });
      filter.catch(secretErr, secretHost.host);
      const logged = String(errorSpy.mock.calls[0][0]);
      expect(logged).not.toContain('supersecrettoken123');
      expect(logged).not.toContain('sk-abcdefghij1234');
      expect(logged).not.toContain('mysecretapikey123');
      expect(logged).not.toContain('mailpass');
      expect(redactConnectionSecrets('smtps://user:pass@smtp.example.com')).toBe(
        'smtps://***@smtp.example.com',
      );
    });
  });
});
