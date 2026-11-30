import { afterEach, describe, expect, it, vi } from 'vitest';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { PipiAdapter } from './pipi.js';

vi.mock('../siteProxy.js', () => ({
  withSiteProxyRequestInit: async (_url: string, options: unknown) => options,
}));

describe('PipiAdapter', () => {
  const adapter = new PipiAdapter();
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

  it('accepts a pipi_pc_token cookie and verifies the account', async () => {
    const authHeaders: Array<string | undefined> = [];
    const base = await serve((req, res) => {
      authHeaders.push(req.headers.authorization);
      if (req.url === '/api/v1/pc/me') {
        reply(res, {
          user: { id: 103632, nickname: '懒猫' },
          points: 510,
          quota: { points: 510 },
        });
        return;
      }
      reply(res, { detail: 'not found' }, 404);
    });

    expect(await adapter.verifyToken(`${base}/`, 'pipi_pc_token=header.payload.signature; other=value')).toMatchObject({
      tokenType: 'session',
      userInfo: { username: '懒猫', displayName: '懒猫' },
      balance: { balance: 510, used: 0, quota: 510 },
      apiToken: null,
    });
    expect(authHeaders).toEqual(['Bearer header.payload.signature', 'Bearer header.payload.signature']);
  });

  it('submits a check-in and reports the granted points', async () => {
    const requests: Array<{ path?: string; method?: string; auth?: string; body: string }> = [];
    const base = await serve((req, res) => {
      let body = '';
      req.on('data', (chunk) => { body += chunk; });
      req.on('end', () => {
        requests.push({ path: req.url, method: req.method, auth: req.headers.authorization, body });
        reply(res, {
          ok: true,
          grantedPoints: 120,
          checkinPoints: 120,
          checkedIn: true,
        });
      });
    });

    expect(await adapter.checkin(base, 'Bearer header.payload.signature')).toEqual({
      success: true,
      message: '签到成功，获得 120 积分',
      reward: '120 积分',
    });
    expect(requests).toEqual([{
      path: '/api/v1/pc/checkin',
      method: 'POST',
      auth: 'Bearer header.payload.signature',
      body: '{}',
    }]);
  });

  it('treats an already checked-in response as success', async () => {
    const base = await serve((_req, res) => reply(res, {
      ok: false,
      already: true,
      message: '今日已签到',
      checkedIn: true,
    }));

    expect(await adapter.checkin(base, 'header.payload.signature')).toEqual({
      success: true,
      message: '今天已经签到',
    });
  });

  it('keeps HTTP 401 so the existing auto-relogin path can run', async () => {
    const base = await serve((_req, res) => reply(res, { detail: '未登录' }, 401));
    expect(await adapter.checkin(base, 'expired')).toMatchObject({
      success: false,
      message: expect.stringContaining('HTTP 401'),
    });
  });
});