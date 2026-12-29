import {
  ArgumentsHost,
  Catch,
  ConflictException,
  ExceptionFilter,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Request, Response } from 'express';

const DEFAULT_ERROR_MESSAGES: Record<number, string> = {
  [HttpStatus.BAD_REQUEST]: 'Bad request.',
  [HttpStatus.UNAUTHORIZED]: 'Authentication is required.',
  [HttpStatus.FORBIDDEN]: 'Access is forbidden.',
  [HttpStatus.NOT_FOUND]: 'Resource not found.',
  [HttpStatus.CONFLICT]: 'Request conflicts with the current resource state.',
  [HttpStatus.INTERNAL_SERVER_ERROR]: 'Internal server error.',
};

const REPEATED_FIELDS: Record<string, string> = { code: 'code', name: 'name', sku: 'SKU' };

@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  catch(error: unknown, host: ArgumentsHost) {
    const exception = this.isRepeatedRecord(error) ? this.repeatedRecord(error) : error;
    const ctx = host.switchToHttp();
    const request = ctx.getRequest<Request>();
    const response = ctx.getResponse<Response>();

    const status =
      exception instanceof HttpException ? exception.getStatus() : HttpStatus.INTERNAL_SERVER_ERROR;

    const payload =
      exception instanceof HttpException
        ? exception.getResponse()
        : { message: 'Internal server error.' };

    const normalized = this.normalizePayload(status, payload);

    response.status(status).json({
      statusCode: status,
      code: normalized.code,
      message: normalized.message,
      details: normalized.details,
      path: request.originalUrl ?? request.url,
      timestamp: new Date().toISOString(),
    });
  }

  // P2002 is Prisma's code for a value that must be unique but is already saved.
  private isRepeatedRecord(error: unknown): error is Prisma.PrismaClientKnownRequestError {
    return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
  }

  private repeatedRecord(error: Prisma.PrismaClientKnownRequestError) {
    const target = error.meta?.target;
    const field = Array.isArray(target)
      ? target.map((column) => REPEATED_FIELDS[String(column)]).find(Boolean)
      : undefined;

    return new ConflictException({
      code: 'ALREADY_EXISTS',
      message: field
        ? `This ${field} is already used. Enter a different ${field}.`
        : 'This record already exists. Check the details and try again.',
    });
  }

  private normalizePayload(status: number, payload: string | object) {
    if (typeof payload === 'string') {
      return {
        code: this.codeFromStatus(status),
        message: payload,
        details: null,
      };
    }

    const record = payload as Record<string, unknown>;
    const rawMessage = record.message;
    const validationMessages = Array.isArray(rawMessage)
      ? rawMessage.filter((message): message is string => typeof message === 'string')
      : null;
    const code =
      typeof record.code === 'string'
        ? record.code
        : validationMessages
          ? 'VALIDATION_ERROR'
          : this.codeFromStatus(status, record.error);

    return {
      code,
      message:
        typeof rawMessage === 'string'
          ? rawMessage
          : validationMessages
            ? 'Validation failed.'
            : (DEFAULT_ERROR_MESSAGES[status] ?? 'Request failed.'),
      details: validationMessages ?? record.details ?? null,
    };
  }

  private codeFromStatus(status: number, error?: unknown) {
    if (typeof error === 'string' && error.length > 0) {
      return error
        .replace(/([a-z])([A-Z])/g, '$1_$2')
        .replace(/[^a-zA-Z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '')
        .toUpperCase();
    }

    return (DEFAULT_ERROR_MESSAGES[status] ?? 'Request failed.')
      .replace(/\.$/, '')
      .replace(/[^a-zA-Z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .toUpperCase();
  }
}
