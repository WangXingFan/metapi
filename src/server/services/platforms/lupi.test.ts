import { afterEach, describe, expect, it, vi } from 'vitest';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { LupiAdapter } from './lupi.js';
import { verifyAccountCredentials } from '../accountVerificationService.js';

vi.mock('../siteProxy.js', () => ({
  withSiteProxyRequestInit: async (_url: string, options: unknown) => options,
}));

describe('LupiAdapter', () => {
  const adapter = new LupiAdapter();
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
      await new Promise<void>((resolve, reject) => active.close(error => error ? reject(error) : resolve()));
    }
  });

  it.each([
    ['test-session', 'chatgpt2api_session=test-session'],
    ['Cookie: chatgpt2api_session=test-session; other=value', 'chatgpt2api_session=test-session; other=value'],
  ])('imports %s with a single verification request and refreshes points', async (credential, cookie) => {
    const requests: Array<{ path?: string; cookie?: string; authorization?: string }> = [];
    const base = await serve((req, res) => {
      requests.push({ path: req.url, cookie: req.headers.cookie, authorization: req.headers.authorization });
      reply(res, { id: 'u_demo', username: 'demo', name: 'Demo', points: 1249 });
    });

    expect(await verifyAccountCredentials(adapter, `${base}/`, credential, undefined, 'session')).toEqual({
      tokenType: 'session', userInfo: { username: 'demo', displayName: 'Demo' },
    });
    expect(requests).toEqual([{ path: '/api/me', cookie, authorization: undefined }]);
    expect(await adapter.getBalance(base, credential)).toEqual({ balance: 1249, used: 0, quota: 1249 });
  });

  it('claims using Cookie authentication and records only the awarded reward', async () => {
    let received: { method?: string; path?: string; cookie?: string; origin?: string; referer?: string; body: string } | undefined;
    const base = await serve((req, res) => {
      let body = '';
      req.on('data', chunk => { body += chunk; });
      req.on('end', () => {
        received = { method: req.method, path: req.url, cookie: req.headers.cookie, origin: req.headers.origin, referer: req.headers.referer, body };
        reply(res, { awarded: true, reward: 15, points: 1264, checked_in_today: true });
      });
    });
    expect(await adapter.checkin(`${base}/`, 'test-session')).toEqual({
      success: true, message: '签到成功，获得 15 积分', reward: '15 积分',
    });
    expect(received).toEqual({ method: 'POST', path: '/api/me/checkin', cookie: 'chatgpt2api_session=test-session', origin: base, referer: `${base}/`, body: '' });
  });

  it('does not count an already completed checkin as a new reward', async () => {
    const base = await serve((_req, res) => reply(res, { awarded: false, reward: 0, points: 1249, checked_in_today: true }));
    expect(await adapter.checkin(base, 'test-session')).toEqual({ success: false, message: '今日已签到' });
  });

  it('reports expired sessions for account verification and checkin', async () => {
    const base = await serve((_req, res) => reply(res, { detail: '密钥无效或已失效，请重新登录' }, 401));
    await expect(verifyAccountCredentials(adapter, base, 'expired', undefined, 'session')).rejects.toThrow('登录令牌无效或已过期');
    expect(await adapter.checkin(base, 'expired')).toMatchObject({ success: false, message: expect.stringContaining('HTTP 401') });
  });

  it.each([
    [{ detail: '签到暂不可用' }, '签到暂不可用'],
    [{ awarded: true, checked_in_today: true, reward: '15' }, '无效的签到奖励'],
  ])('rejects unsuccessful or malformed checkin responses: %j', async (payload, message) => {
    const base = await serve((_req, res) => reply(res, payload));
    expect(await adapter.checkin(base, 'test-session')).toMatchObject({ success: false, message: expect.stringContaining(message) });
  });
});
