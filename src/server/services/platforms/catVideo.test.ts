import { afterEach, describe, expect, it, vi } from 'vitest';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { CatVideoAdapter } from './catVideo.js';

vi.mock('../siteProxy.js', () => ({
  withSiteProxyRequestInit: async (_url: string, options: unknown) => options,
}));

describe('CatVideoAdapter', () => {
  const adapter = new CatVideoAdapter();
  let server: ReturnType<typeof createServer> | undefined;

  async function serve(handler: (req: IncomingMessage, res: ServerResponse) => void) {
    server = createServer(handler);
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  }

  function reply(res: ServerResponse, payload: unknown, status = 200) {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(payload));
  }

  afterEach(async () => {
    if (server) {
      const active = server;
      server = undefined;
      active.closeAllConnections();
      await new Promise<void>((resolve, reject) => active.close((error) => error ? reject(error) : resolve()));
    }
  });

  it.each([
    ['header.payload.signature', 'session=header.payload.signature'],
    ['Cookie: session=header.payload.signature; other=value', 'session=header.payload.signature; other=value'],
  ])('verifies the account and reads native credits using %s', async (credential, cookie) => {
    const requests: Array<{ path?: string; cookie?: string; auth?: string }> = [];
    const base = await serve((req, res) => {
      requests.push({ path: req.url, cookie: req.headers.cookie, auth: req.headers.authorization });
      reply(res, {
        authenticated: true,
        user: { id: 42, username: 'cat-user', display_name: 'Cat User', credits: 57 },
      });
    });

    expect(await adapter.verifyToken(`${base}/`, credential)).toEqual({
      tokenType: 'session',
      userInfo: { username: 'cat-user', displayName: 'Cat User' },
      balance: { balance: 57, used: 0, quota: 57 },
      apiToken: null,
    });
    expect(requests).toEqual([
      { path: '/api/me', cookie, auth: undefined },
      { path: '/api/me', cookie, auth: undefined },
    ]);
  });

  it('checks status then posts the session cookie and reports new credits', async () => {
    const requests: Array<{ path?: string; method?: string; cookie?: string; body: string }> = [];
    const base = await serve((req, res) => {
      let body = '';
      req.on('data', (chunk) => { body += chunk; });
      req.on('end', () => {
        requests.push({ path: req.url, method: req.method, cookie: req.headers.cookie, body });
        reply(res, req.url === '/api/sign-in/status'
          ? { authenticated: true, signed_today: false, merchant: false }
          : { success: true, credits: 7, max: 50 });
      });
    });

    expect(await adapter.checkin(`${base}/`, 'session=test-session')).toEqual({
      success: true, message: '签到成功，获得 7 积分', reward: '7 积分',
    });
    expect(requests).toEqual([
      { path: '/api/sign-in/status', method: 'GET', cookie: 'session=test-session', body: '' },
      { path: '/api/sign-in', method: 'POST', cookie: 'session=test-session', body: '' },
    ]);
  });

  it.each([
    [{ authenticated: true, signed_today: true, today_credits: 7 }, '今日已签到'],
    [{ authenticated: true, merchant: true }, 'CatVideo 商户账号不支持签到'],
    [{ authenticated: false }, 'CatVideo Session Token 无效或已过期，请重新登录站点并更新 Cookie'],
  ])('does not claim when status prevents signing in: %j', async (status, message) => {
    const requests: string[] = [];
    const base = await serve((req, res) => {
      requests.push(`${req.method} ${req.url}`);
      reply(res, status);
    });
    expect(await adapter.checkin(base, 'test-session')).toEqual({ success: false, message });
    expect(requests).toEqual(['GET /api/sign-in/status']);
  });

  it.each([
    [{ error: '今日已签到', signed_today: true }, '今日已签到'],
    [{ success: false, error: '签到暂不可用' }, '签到暂不可用'],
  ])('preserves a rejected claim without recording a new reward: %j', async (response, message) => {
    const base = await serve((req, res) => reply(res, req.url === '/api/sign-in/status'
      ? { authenticated: true, signed_today: false, merchant: false }
      : response));
    expect(await adapter.checkin(base, 'test-session')).toEqual({ success: false, message });
  });

  it('rejects expired sessions during account verification and balance refresh', async () => {
    const base = await serve((_req, res) => reply(res, { authenticated: false }));
    expect(await adapter.verifyToken(base, 'expired')).toEqual({ tokenType: 'unknown' });
    await expect(adapter.getBalance(base, 'expired')).rejects.toThrow('Session Token 无效或已过期');
  });

  it('keeps HTTP failures visible to the checkin service', async () => {
    const base = await serve((_req, res) => reply(res, { detail: '未登录' }, 401));
    expect(await adapter.checkin(base, 'expired')).toMatchObject({
      success: false, message: expect.stringContaining('HTTP 401'),
    });
  });
});
