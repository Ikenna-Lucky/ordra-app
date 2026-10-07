import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus } from '@nestjs/common';
import { Request, Response } from 'express';

const DEFAULT_ERROR_MESSAGES: Record<number, string> = {
  [HttpStatus.BAD_REQUEST]: 'Bad request.',
  [HttpStatus.UNAUTHORIZED]: 'Authentication is required.',
  [HttpStatus.FORBIDDEN]: 'Access is forbidden.',
  [HttpStatus.NOT_FOUND]: 'Resource not found.',
  [HttpStatus.CONFLICT]: 'Request conflicts with the current resource state.',
  [HttpStatus.INTERNAL_SERVER_ERROR]: 'Internal server error.',
};

@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost) {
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
