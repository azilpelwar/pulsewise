import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, request, setAuthToken, setUnauthenticatedHandler } from './client';

afterEach(() => {
  vi.unstubAllGlobals();
  setAuthToken(null);
  setUnauthenticatedHandler(null);
});

describe('api client', () => {
  it('calls paths under /api', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('{"status":"ok"}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(request('/healthz')).resolves.toEqual({ status: 'ok' });
    expect(fetchMock.mock.calls[0]?.[0]).toBe('/api/healthz');
  });

  it('turns the error shape into an ApiError', async () => {
    const body = { error: { code: 'NOT_FOUND', message: 'Not found', details: [] } };
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status: 404 })));
    await expect(request('/x')).rejects.toMatchObject({
      status: 404,
      code: 'NOT_FOUND',
      message: 'Not found',
    });
  });

  it('maps a network failure to a readable message', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('fail')));
    await expect(request('/x')).rejects.toBeInstanceOf(ApiError);
  });

  it('ignores a late 401 that belongs to a token that is no longer current', async () => {
    const handler = vi.fn();
    setUnauthenticatedHandler(handler);
    setAuthToken('token-A');
    let answer!: (r: Response) => void;
    vi.stubGlobal('fetch', vi.fn().mockReturnValue(new Promise<Response>((resolve) => (answer = resolve))));
    const pending = request('/me/profile').catch((e: unknown) => e);
    setAuthToken('token-B'); // the user signed in again while the call was in flight
    answer(
      new Response(JSON.stringify({ error: { code: 'UNAUTHENTICATED', message: 'x', details: [] } }), {
        status: 401,
      }),
    );
    expect(await pending).toBeInstanceOf(ApiError);
    expect(handler).not.toHaveBeenCalled();
  });

  it('still signs out on a 401 for the current token', async () => {
    const handler = vi.fn();
    setUnauthenticatedHandler(handler);
    setAuthToken('token-A');
    const body = { error: { code: 'UNAUTHENTICATED', message: 'x', details: [] } };
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status: 401 })));
    await request('/me/profile').catch(() => undefined);
    expect(handler).toHaveBeenCalledTimes(1);
  });
});
