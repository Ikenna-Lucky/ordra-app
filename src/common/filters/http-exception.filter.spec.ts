import { BadRequestException, ForbiddenException, HttpException } from '@nestjs/common';
import { HttpExceptionFilter } from './http-exception.filter';

describe('HttpExceptionFilter', () => {
  it('normalizes standard HTTP exceptions for frontend display', () => {
    const { filter, response } = filterFixture();

    filter.catch(new ForbiddenException('Missing required permission: operations.jobs.read'), {
      switchToHttp: () => ({
        getRequest: () => ({ originalUrl: '/api/operations/jobs' }),
        getResponse: () => response,
      }),
    } as never);

    expect(response.status).toHaveBeenCalledWith(403);
    expect(response.json).toHaveBeenCalledWith({
      statusCode: 403,
      code: 'FORBIDDEN',
      message: 'Missing required permission: operations.jobs.read',
      details: null,
      path: '/api/operations/jobs',
      timestamp: expect.any(String) as string,
    });
  });

  it('normalizes validation exceptions with details', () => {
    const { filter, response } = filterFixture();

    filter.catch(
      new BadRequestException([
        'tenantSlug must be a string',
        'password must be longer than or equal to 8 characters',
      ]),
      {
        switchToHttp: () => ({
          getRequest: () => ({ originalUrl: '/api/auth/login' }),
          getResponse: () => response,
        }),
      } as never,
    );

    expect(response.status).toHaveBeenCalledWith(400);
    expect(response.json).toHaveBeenCalledWith({
      statusCode: 400,
      code: 'VALIDATION_ERROR',
      message: 'Validation failed.',
      details: [
        'tenantSlug must be a string',
        'password must be longer than or equal to 8 characters',
      ],
      path: '/api/auth/login',
      timestamp: expect.any(String) as string,
    });
  });

  it('preserves explicit backend error codes', () => {
    const { filter, response } = filterFixture();

    filter.catch(
      new HttpException(
        {
          code: 'SUBSCRIPTION_READ_ONLY',
          message: 'Tenant subscription is read-only.',
          details: { status: 'READ_ONLY' },
        },
        403,
      ),
      {
        switchToHttp: () => ({
          getRequest: () => ({ originalUrl: '/api/example' }),
          getResponse: () => response,
        }),
      } as never,
    );

    expect(response.json).toHaveBeenCalledWith({
      statusCode: 403,
      code: 'SUBSCRIPTION_READ_ONLY',
      message: 'Tenant subscription is read-only.',
      details: { status: 'READ_ONLY' },
      path: '/api/example',
      timestamp: expect.any(String) as string,
    });
  });

  it('does not expose unexpected error internals', () => {
    const { filter, response } = filterFixture();

    filter.catch(new Error('database password leaked in stack'), {
      switchToHttp: () => ({
        getRequest: () => ({ originalUrl: '/api/example' }),
        getResponse: () => response,
      }),
    } as never);

    expect(response.status).toHaveBeenCalledWith(500);
    expect(response.json).toHaveBeenCalledWith({
      statusCode: 500,
      code: 'INTERNAL_SERVER_ERROR',
      message: 'Internal server error.',
      details: null,
      path: '/api/example',
      timestamp: expect.any(String) as string,
    });
  });
});

function filterFixture() {
  const response = {
    status: jest.fn().mockReturnThis(),
    json: jest.fn(),
  };

  return {
    filter: new HttpExceptionFilter(),
    response,
  };
}
