import { HttpException, HttpStatus, Injectable, PipeTransform } from '@nestjs/common';
import type { ZodError, ZodTypeAny } from 'zod';

export interface ValidationIssueItem {
  path: string;
  message: string;
}

export function formatZodIssues(error: ZodError): ValidationIssueItem[] {
  return error.issues.map((issue) => ({
    path: issue.path.length > 0 ? issue.path.join('.') : 'body',
    message: issue.message,
  }));
}

/**
 * Lightweight NestJS pipe validating request payloads against a Zod schema
 * and rejecting malformed inputs with a structured 400 Bad Request envelope.
 */
@Injectable()
export class ZodValidationPipe<T extends ZodTypeAny = ZodTypeAny> implements PipeTransform {
  constructor(private readonly schema: T) {}

  transform(value: unknown) {
    const result = this.schema.safeParse(value);
    if (result.success) {
      return result.data;
    }
    const issues = formatZodIssues(result.error);
    const first = issues[0];
    const summary = first
      ? `Invalid request payload (${first.path}): ${first.message}`
      : 'Invalid request payload';
    throw new HttpException(
      {
        statusCode: HttpStatus.BAD_REQUEST,
        message: summary,
        errors: issues,
      },
      HttpStatus.BAD_REQUEST,
    );
  }
}
