import { afterEach, describe, expect, it, vi } from 'vitest';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { RecelerAdapter } from './receler.js';
import { verifyAccountCredentials } from '../accountVerificationService.js';

vi.mock('../siteProxy.js', () => ({
  withSiteProxyRequestInit: async (_url: string, options: unknown) => options,
}));

describe('RecelerAdapter', () => {
  const adapter = new RecelerAdapter();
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
    ['test-session', 'receler_session=test-session'],
    ['receler_session=test-session', 'receler_session=test-session'],
    ['Cookie: receler_session=test-session; theme=dark', 'receler_session=test-session; theme=dark'],
  ])('imports %s with a session cookie and refreshes credits', async (credential, cookie) => {
    const requests: Array<{ path?: string; cookie?: string; authorization?: string }> = [];
    const base = await serve((req, res) => {
      requests.push({ path: req.url, cookie: req.headers.cookie, authorization: req.headers.authorization });
      reply(res, {
        user: { userId: 178, username: 'receler-user', displayName: 'Receler User', role: 1, credits: 200 },
      });
    });

    expect(await verifyAccountCredentials(adapter, `${base}/`, credential, undefined, 'session')).toEqual({
      tokenType: 'session',
      userInfo: { username: 'receler-user', displayName: 'Receler User', role: 1 },
    });
    expect(await adapter.getBalance(base, credential)).toEqual({ balance: 200, used: 0, quota: 200 });
    expect(requests).toEqual([
      { path: '/api/nova/me', cookie, authorization: undefined },
      { path: '/api/nova/me', cookie, authorization: undefined },
    ]);
  });

  it('checks the daily status then claims and records the awarded credits', async () => {
    const requests: Array<{ path?: string; method?: string; cookie?: string }> = [];
    const base = await serve((req, res) => {
      requests.push({ path: req.url, method: req.method, cookie: req.headers.cookie });
      if (req.url === '/api/nova/studio/account?limit=1') {
        reply(res, {
          checkin: { checkedInToday: false, dailyCheckinEnabled: true, dailyCheckinCredits: 50 },
        });
        return;
      }
      if (req.url === '/api/nova/studio/checkin' && req.method === 'POST') {
        reply(res, { ok: true, awarded: 50, balance: 250 });
        return;
      }
      reply(res, { message: 'unexpected request' }, 404);
    });

    expect(await adapter.checkin(`${base}/`, 'test-session')).toEqual({
      success: true,
      message: '签到成功，获得 50 积分',
      reward: '50 积分',
    });
    expect(requests).toEqual([
      { path: '/api/nova/studio/account?limit=1', method: 'GET', cookie: 'receler_session=test-session' },
      { path: '/api/nova/studio/checkin', method: 'POST', cookie: 'receler_session=test-session' },
    ]);
  });

  it.each([
    [{ checkin: { checkedInToday: true, dailyCheckinEnabled: true } }, '今日已签到'],
    [{ checkin: { checkedInToday: false, dailyCheckinEnabled: false } }, 'Receler 未开启每日签到'],
    [{ checkin: {} }, 'Receler 签到状态响应无效'],
    [{}, 'Receler 签到状态响应无效'],
  ])('does not claim when the daily status prevents check-in: %j', async (status, message) => {
    const requests: string[] = [];
    const base = await serve((req, res) => {
      requests.push(`${req.method} ${req.url}`);
      reply(res, status);
    });
    expect(await adapter.checkin(base, 'test-session')).toEqual({ success: false, message });
    expect(requests).toEqual(['GET /api/nova/studio/account?limit=1']);
  });

  it.each([
    [{ ok: false, message: '签到暂不可用' }, '签到暂不可用'],
    [{}, 'Receler 签到失败'],
    [{ ok: false, message: '今天已经签过到啦，明天再来吧', alreadyCheckedIn: true }, '今日已签到'],
  ])('keeps a rejected claim without recording a new reward: %j', async (claim, expected) => {
    const base = await serve((req, res) => {
      if (req.url === '/api/nova/studio/account?limit=1') {
        reply(res, { checkin: { checkedInToday: false, dailyCheckinEnabled: true } });
        return;
      }
      reply(res, claim, claim.alreadyCheckedIn === true ? 400 : 200);
    });
    expect(await adapter.checkin(base, 'test-session')).toEqual({ success: false, message: expected });
  });

  it('reports expired sessions during verification, balance refresh, and check-in', async () => {
    const base = await serve((_req, res) => {
      reply(res, { error: 'AUTH_REQUIRED', message: '请先登录' }, 401);
    });
    await expect(
      verifyAccountCredentials(adapter, base, 'expired', undefined, 'session'),
    ).rejects.toThrow('请先登录');
    expect(await adapter.getUserInfo(base, 'expired')).toBeNull();
    await expect(adapter.getBalance(base, 'expired')).rejects.toThrow('HTTP 401');
    expect(await adapter.checkin(base, 'expired')).toEqual({ success: false, message: '请先登录' });
  });

  it('rejects invalid credit payloads and keeps check-in disabled', async () => {
    const base = await serve((_req, res) => {
      reply(res, { user: { userId: 1, username: 'receler-user', credits: '200' } });
    });
    await expect(adapter.getBalance(base, 'test-session')).rejects.toThrow('Receler 返回无效的积分余额');
    expect(adapter.apiTokenCapabilities).toEqual({ create: false, update: false, delete: false });
    expect(await adapter.getModels(base, 'test-session')).toEqual([]);
    expect(await adapter.login(base, 'user', 'password')).toEqual({
      success: false,
      message: 'Receler Studio 登录需要网页验证，请先在原站登录后导入 Session / Cookie',
    });
  });
});
