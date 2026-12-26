import { ForbiddenException } from '@nestjs/common';
import { TURNSTILE_ERROR, TurnstileService } from './turnstile.service';

function makeService(secret: string | undefined) {
  const config = { get: jest.fn().mockReturnValue(secret) };
  return new TurnstileService(config as never);
}

describe('TurnstileService', () => {
  const realFetch = global.fetch;

  afterEach(() => {
    global.fetch = realFetch;
    jest.restoreAllMocks();
  });

  it('is disabled and skips verification when no secret is set', async () => {
    const fetchMock = jest.fn();
    global.fetch = fetchMock as never;
    const service = makeService(undefined);
    expect(service.enabled).toBe(false);
    await expect(service.verify(undefined)).resolves.toBeUndefined();
    await expect(service.verify('any-token')).resolves.toBeUndefined();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('treats a blank secret as disabled', () => {
    expect(makeService('   ').enabled).toBe(false);
  });

  it('accepts a token Cloudflare verifies, sending secret/response/remoteip', async () => {
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ success: true }),
    });
    global.fetch = fetchMock as never;
    const service = makeService('test-secret');
    expect(service.enabled).toBe(true);

    await expect(
      service.verify('good-token', '203.0.113.7'),
    ).resolves.toBeUndefined();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(
      'https://challenges.cloudflare.com/turnstile/v0/siteverify',
    );
    const body = init.body as URLSearchParams;
    expect(body.get('secret')).toBe('test-secret');
    expect(body.get('response')).toBe('good-token');
    expect(body.get('remoteip')).toBe('203.0.113.7');
  });

  it('rejects a missing token without calling Cloudflare', async () => {
    const fetchMock = jest.fn();
    global.fetch = fetchMock as never;
    const service = makeService('test-secret');
    await expect(service.verify(undefined)).rejects.toThrow(
      new ForbiddenException(TURNSTILE_ERROR),
    );
    await expect(service.verify('')).rejects.toThrow(
      new ForbiddenException(TURNSTILE_ERROR),
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects a token Cloudflare refuses', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        success: false,
        'error-codes': ['invalid-input-response'],
      }),
    }) as never;
    const service = makeService('test-secret');
    await expect(service.verify('bad-token')).rejects.toThrow(
      new ForbiddenException(TURNSTILE_ERROR),
    );
  });

  it('fails closed when siteverify is unreachable or times out', async () => {
    global.fetch = jest
      .fn()
      .mockRejectedValue(new Error('network down')) as never;
    const service = makeService('test-secret');
    await expect(service.verify('good-token')).rejects.toThrow(
      new ForbiddenException(TURNSTILE_ERROR),
    );
  });

  it('fails closed on a non-200 siteverify response', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: false,
      status: 503,
      json: async () => ({}),
    }) as never;
    const service = makeService('test-secret');
    await expect(service.verify('good-token')).rejects.toThrow(
      new ForbiddenException(TURNSTILE_ERROR),
    );
  });

  it('omits a malformed remoteip instead of forwarding it', async () => {
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ success: true }),
    });
    global.fetch = fetchMock as never;
    const service = makeService('test-secret');
    await service.verify('good-token', 'not an ip; drop table');
    const body = fetchMock.mock.calls[0][1].body as URLSearchParams;
    expect(body.get('remoteip')).toBeNull();
  });
});
