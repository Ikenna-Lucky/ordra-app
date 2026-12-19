import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../database/prisma.service';
import { GmailDeliveryService } from './gmail-delivery.service';
describe('Gmail HTTPS delivery', () => {
  const config = {
    GMAIL_SENDER_EMAIL: 'sender@gmail.com',
    GMAIL_CLIENT_ID: 'client',
    GMAIL_CLIENT_SECRET: 'secret',
    GMAIL_REFRESH_TOKEN: 'refresh',
  };
  const fetchMock = jest.fn();
  const originalFetch = global.fetch;
  beforeEach(() => {
    global.fetch = fetchMock;
    fetchMock.mockReset();
  });
  afterAll(() => {
    global.fetch = originalFetch;
  });
  function service() {
    return new GmailDeliveryService(
      {} as PrismaService,
      { getOrThrow: (key: keyof typeof config) => config[key] } as unknown as ConfigService,
    );
  }
  it('refreshes OAuth access and sends base64url MIME over HTTPS', async () => {
    fetchMock
      .mockResolvedValueOnce({ ok: true, json: () => Promise.resolve({ access_token: 'access' }) })
      .mockResolvedValueOnce({ ok: true, json: () => Promise.resolve({ id: 'mail-id' }) });
    await expect(service().send('owner@example.test', 'Ordra invitation', 'Hello')).resolves.toBe(
      'mail-id',
    );
    expect((fetchMock.mock.calls as Array<[string, RequestInit]>)[0][0]).toBe('https://oauth2.googleapis.com/token');
    expect((fetchMock.mock.calls as Array<[string, RequestInit]>)[1][0]).toBe(
      'https://gmail.googleapis.com/gmail/v1/users/me/messages/send',
    );
    const body = JSON.parse(
      (fetchMock.mock.calls as Array<[string, RequestInit]>)[1][1].body as string,
    ) as { raw: string };
    expect(Buffer.from(body.raw, 'base64url').toString()).toContain('To: owner@example.test');
  });
  it('rejects header injection before contacting Gmail', async () => {
    await expect(
      service().send('victim@example.test\r\nBcc: other@example.test', 'subject', 'body'),
    ).rejects.toThrow('Invalid mail header');
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it('does not send mail if token refresh fails', async () => {
    fetchMock.mockResolvedValueOnce({ ok: false });
    await expect(service().send('owner@example.test', 'subject', 'body')).rejects.toThrow(
      'authorization',
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
