import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { readFileSync } from 'node:fs';
import { AnyRouterAdapter } from './anyrouter.js';

vi.mock('../siteProxy.js', () => ({
  withSiteProxyRequestInit: async (_url: string, options: unknown) => options,
}));

const CHALLENGE = readFileSync(new URL('./__fixtures__/anyrouter-challenge.html', import.meta.url), 'utf8');
const SHIELD_COOKIE = 'acw_sc__v2=699dbedad126579b6bc0ebb91eaae8d7af3548b5';
const TOKEN = 'system-access-token';

describe('AnyRouter Bearer management requests behind a shield', () => {
  let server: ReturnType<typeof createServer>;
  let baseUrl: string;
  let tokenList: 'full' | 'masked' | 'empty';
  let requests: Array<{ path: string; method?: string; headers: IncomingMessage['headers'] }>;

  function reply(res: ServerResponse, payload: unknown, status = 200) {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(payload));
  }

  beforeEach(async () => {
    tokenList = 'full';
    requests = [];
    server = createServer((req, res) => {
      const path = req.url || '/';
      requests.push({ path, method: req.method, headers: req.headers });
      if (path === '/v1/models') {
        reply(res, { error: { message: 'invalid API key' } }, 401);
        return;
      }
      if (req.headers.authorization !== `Bearer ${TOKEN}` || req.headers['new-api-user'] !== '4242') {
        reply(res, { success: false, message: 'Unauthorized, invalid access token' }, 401);
        return;
      }
      if (!req.headers.cookie?.includes(SHIELD_COOKIE)) {
        res.writeHead(200, {
          'Content-Type': 'text/html',
          'Set-Cookie': 'cdn_sec_tc=challenge-seed; Path=/; HttpOnly',
        });
        res.end(CHALLENGE);
        return;
      }
      if (!req.headers.cookie.includes('cdn_sec_tc=challenge-seed')) {
        reply(res, { success: false, message: 'missing shield context' }, 403);
        return;
      }
      if (path === '/api/user/self') {
        reply(res, { success: true, data: { id: 4242, username: 'test-user', quota: 1000000, used_quota: 500000 } });
      } else if (path.startsWith('/api/token/?')) {
        reply(res, { success: true, data: { items: tokenList === 'empty' ? [] : [
          { id: 7, name: 'default', key: tokenList === 'masked' ? 'sk-***key' : 'sk-complete-key', status: 1 },
        ] } });
      } else if (path === '/api/token/7/key' && req.method === 'POST') {
        reply(res, { success: true, data: { key: 'sk-complete-key' } });
      } else {
        reply(res, { success: false, message: 'not found' }, 404);
      }
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterEach(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  });

  it.each(['full', 'masked', 'empty'] as const)('verifies an account with a %s key list without probing cookie identities', async (mode) => {
    tokenList = mode;
    const result = await new AnyRouterAdapter().verifyToken(baseUrl, TOKEN, 4242);
    expect(result).toMatchObject({
      tokenType: 'session', userInfo: { username: 'test-user' },
      balance: { balance: 2, used: 1, quota: 3 },
      apiToken: mode === 'empty' ? null : 'sk-complete-key',
    });
    const managementRequests = requests.filter(request => request.path.startsWith('/api/'));
    expect(managementRequests.every(request => request.headers.authorization === `Bearer ${TOKEN}`
      && request.headers['new-api-user'] === '4242'
      && !request.headers.cookie?.includes(`session=${TOKEN}`))).toBe(true);
    expect(managementRequests.filter(request => request.path === '/api/user/self')).toHaveLength(2);
  });

  it('refreshes the balance after the same Bearer shield challenge', async () => {
    expect(await new AnyRouterAdapter().getBalance(baseUrl, TOKEN, 4242))
      .toMatchObject({ balance: 2, used: 1, quota: 3 });
    expect(requests.every(request => request.headers.authorization === `Bearer ${TOKEN}`)).toBe(true);
  });

  it('verifies an explicit session without model probing or key synchronization', async () => {
    const result = await new AnyRouterAdapter().verifyToken(baseUrl, TOKEN, 4242, {
      sessionOnly: true, skipEnrichment: true,
    });
    expect(result).toMatchObject({ tokenType: 'session', userInfo: { username: 'test-user' }, apiToken: null });
    expect(requests.map(request => request.path)).toEqual(['/api/user/self', '/api/user/self']);
  });
});
