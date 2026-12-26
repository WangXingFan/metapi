import { afterEach, describe, expect, it, vi } from 'vitest';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { MengmaAdapter } from './mengma.js';
import { verifyAccountCredentials } from '../accountVerificationService.js';

vi.mock('../siteProxy.js', () => ({
  withSiteProxyRequestInit: async (_url: string, options: unknown) => options,
}));

describe('MengmaAdapter', () => {
  const adapter = new MengmaAdapter();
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
    ['test-jwt-token', 'Bearer test-jwt-token'],
    ['Bearer test-jwt-token', 'Bearer test-jwt-token'],
    ['Authorization: Bearer test-jwt-token', 'Bearer test-jwt-token'],
  ])('imports %s as a Bearer session from a /checkin link and reads the native balance', async (credential, authorization) => {
    const requests: Array<{ method?: string; path?: string; authorization?: string }> = [];
    const base = await serve((req, res) => {
      requests.push({ method: req.method, path: req.url, authorization: req.headers.authorization });
      reply(res, {
        user: {
          id: 214,
          name: 'Zber',
          email: 'fanxing993@example.com',
          balance: 2315.89,
          role: 'user',
          status: 'active',
        },
      });
    });

    expect(await verifyAccountCredentials(adapter, `${base}/checkin`, credential, undefined, 'session')).toEqual({
      tokenType: 'session',
      userInfo: { username: 'Zber', displayName: 'Zber', email: 'fanxing993@example.com' },
    });
    expect(await adapter.getBalance(`${base}/checkin/`, credential)).toEqual({
      balance: 2315.89,
      used: 0,
      quota: 2315.89,
    });
    expect(requests).toEqual([
      { method: 'GET', path: '/api/auth/me', authorization },
      { method: 'GET', path: '/api/auth/me', authorization },
    ]);
  });

  it('checks the daily status then claims the CNY balance reward', async () => {
    const requests: Array<{ method?: string; path?: string; authorization?: string }> = [];
    const base = await serve((req, res) => {
      requests.push({ method: req.method, path: req.url, authorization: req.headers.authorization });
      if (req.url === '/api/user/checkin' && req.method === 'GET') {
        reply(res, { enabled: true, checked_today: false, streak: 2 });
        return;
      }
      if (req.url === '/api/user/checkin' && req.method === 'POST') {
        reply(res, { reward: 121.97, balance: 2437.86, checked_today: true });
        return;
      }
      reply(res, { error: 'not found' }, 404);
    });

    expect(await adapter.checkin(`${base}/`, 'test-jwt-token')).toEqual({
      success: true,
      message: '签到成功，到账 ¥121.97',
      reward: '121.97 元',
    });
    expect(requests).toEqual([
      { method: 'GET', path: '/api/user/checkin', authorization: 'Bearer test-jwt-token' },
      { method: 'POST', path: '/api/user/checkin', authorization: 'Bearer test-jwt-token' },
    ]);
  });

  it.each([
    [{ enabled: true, checked_today: true, today_reward: 121.97 }, '今日已签到'],
    [{ enabled: false, checked_today: false }, 'MengMa AI 未开启每日签到'],
    [{ enabled: true }, 'MengMa AI 签到状态响应无效'],
    [{}, 'MengMa AI 签到状态响应无效'],
  ])('does not claim when the daily status prevents check-in: %j', async (status, message) => {
    const requests: string[] = [];
    const base = await serve((req, res) => {
      requests.push(`${req.method} ${req.url}`);
      reply(res, status);
    });
    expect(await adapter.checkin(base, 'test-jwt-token')).toEqual({ success: false, message });
    expect(requests).toEqual(['GET /api/user/checkin']);
  });

  it.each([
    [{ checked_today: true, error: '今天已经签到过了' }, 409, '今日已签到'],
    [{ error: '服务繁忙' }, 500, '服务繁忙'],
    [{ reward: '121.97' }, 200, 'MengMa AI 返回无效的签到奖励'],
    [{}, 200, 'MengMa AI 返回无效的签到奖励'],
  ])('keeps a rejected claim without recording a new reward: %j', async (claim, status, expected) => {
    const base = await serve((req, res) => {
      if (req.method === 'GET') {
        reply(res, { enabled: true, checked_today: false });
        return;
      }
      reply(res, claim, status);
    });
    expect(await adapter.checkin(base, 'test-jwt-token')).toEqual({ success: false, message: expected });
  });

  it('reports expired or invalid sessions during verification, balance refresh, and check-in', async () => {
    const base = await serve((_req, res) => {
      reply(res, { error: '登录已过期，请重新登录' }, 401);
    });
    await expect(
      verifyAccountCredentials(adapter, base, 'expired', undefined, 'session'),
    ).rejects.toThrow('登录令牌无效或已过期');
    expect(await adapter.getUserInfo(base, 'expired')).toBeNull();
    await expect(adapter.getBalance(base, 'expired')).rejects.toThrow('HTTP 401');
    expect(await adapter.checkin(base, 'expired')).toEqual({
      success: false,
      message: '登录已过期，请重新登录',
    });
  });

  it('rejects invalid balance payloads and keeps key management disabled', async () => {
    const base = await serve((_req, res) => {
      reply(res, { user: { id: 214, name: 'Zber', balance: '2315.89' } });
    });
    await expect(adapter.getBalance(base, 'test-jwt-token')).rejects.toThrow('MengMa AI 返回无效的账户余额');
    expect(adapter.apiTokenCapabilities).toEqual({ create: false, update: false, delete: false });
    expect(await adapter.getModels(base, 'test-jwt-token')).toEqual([]);
    expect(await adapter.login(base, 'user', 'password')).toEqual({
      success: false,
      message: 'MengMa AI 登录需要网页完成 Cloudflare Turnstile 人机验证，请先在原站登录后导入 Bearer Token',
    });
  });
});
