import { afterEach, describe, expect, it, vi } from 'vitest';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { readFileSync } from 'node:fs';
import { readPlatformResponse, withPlatformRequestTimeout } from './platformRequest.js';
import { NewApiAdapter } from './newApi.js';
import { verifyAccountCredentials, formatAccountOperationError } from '../accountVerificationService.js';
import { isCloudflareChallenge, isTokenExpiredError } from '../alertRules.js';

vi.mock('../siteProxy.js', () => ({
  withSiteProxyRequestInit: async (_url: string, options: unknown) => options,
}));

let server: Server | undefined;
afterEach(async () => {
  vi.restoreAllMocks();
  if (server) {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server!.close(() => resolve()));
    server = undefined;
  }
});

describe('platform operation deadlines', () => {
  it.each([false, true])('aborts stalled HTTP requests and stops retries (headers sent: %s)', async (sendHeaders) => {
    const logs = vi.spyOn(console, 'info').mockImplementation(() => {});
    let requestCount = 0;
    let finishClosed!: () => void;
    const closed = new Promise<void>(resolve => { finishClosed = resolve; });
    server = createServer((_req, res) => {
      requestCount++;
      res.on('close', finishClosed);
      if (sendHeaders) { res.writeHead(200, { 'Content-Type': 'application/json' }); res.write('{'); }
    });
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    let operation!: Promise<unknown>;
    const result = withPlatformRequestTimeout(() => {
      operation = new NewApiAdapter().verifyToken(base, 'secret-token', 42, { sessionOnly: true, skipEnrichment: true });
      return operation;
    }, 200, 'verification deadline');
    await expect(result).rejects.toThrow('verification deadline');
    await expect(operation).rejects.toThrow('verification deadline');
    await closed;
    expect(requestCount).toBe(1);
    expect(JSON.stringify(logs.mock.calls)).not.toContain('secret-token');
    expect(JSON.stringify(logs.mock.calls)).toContain('elapsedMs');
  });

  it('keeps concurrent operation cancellation isolated and redacts request secrets in logs', async () => {
    const logs = vi.spyOn(console, 'info').mockImplementation(() => {});
    server = createServer((req, res) => {
      if (req.url?.startsWith('/fast')) res.end('{}');
    });
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const slow = withPlatformRequestTimeout(() => readPlatformResponse(`${base}/slow`), 100, 'slow deadline');
    const rejected = expect(slow).rejects.toThrow('slow deadline');
    await withPlatformRequestTimeout(() => readPlatformResponse(`${base}/fast?token=secret-query`, {
      headers: { Authorization: 'Bearer secret-header', Cookie: 'session=secret-cookie' },
    }), 1000, 'fast deadline');
    await rejected;
    const output = JSON.stringify(logs.mock.calls);
    expect(output).not.toMatch(/secret-query|secret-header|secret-cookie/);
    expect(output).toContain('operationId');
    expect(logs.mock.calls.map(call => JSON.parse(call[1]))).toContainEqual(expect.objectContaining({ status: 200 }));
  });
});

describe('account verification policy', () => {
  it('passes lightweight session verification options to the adapter', async () => {
    const adapter = new NewApiAdapter();
    const verify = vi.spyOn(adapter, 'verifyToken').mockResolvedValue({ tokenType: 'session', userInfo: { username: 'demo' } });
    await verifyAccountCredentials(adapter, 'https://example.com', 'credential', 42, 'session');
    expect(verify).toHaveBeenCalledWith('https://example.com', 'credential', 42, { sessionOnly: true, skipEnrichment: true });
  });

  it.each([
    ['fetch failed', '站点连接失败'],
    ['shield challenge blocked request', '站点防护验证未通过'],
    ['HTTP 401: invalid token', '登录令牌无效或已过期'],
    ['new-api-user 与登录用户不匹配', '平台用户 ID 与凭据不匹配'],
    ['missing New-Api-User', '需要平台用户 ID'],
  ])('explains %s with an actionable error', (error, expected) => {
    expect(formatAccountOperationError(new Error(error))).toContain(expected);
  });

  it('preserves the existing challenge and token-expiry classification', () => {
    expect(isCloudflareChallenge(formatAccountOperationError('Cloudflare challenge required'))).toBe(true);
    expect(isTokenExpiredError({ message: formatAccountOperationError('HTTP 401: invalid token') })).toBe(true);
    expect(isTokenExpiredError({ message: formatAccountOperationError('无权进行此操作，未登录且未提供 access token') })).toBe(false);
  });
});

describe('platform request architecture', () => {
  it('routes adapter and shield HTTP reads through the shared cancellation boundary', () => {
    for (const file of ['base.ts', 'newApi.ts', 'newApiShield.ts']) {
      const source = readFileSync(new URL(file, import.meta.url), 'utf8');
      expect(source).toContain('readPlatformResponse(');
      expect(source).not.toMatch(/await fetch\(/);
    }
    const source = readFileSync(new URL('platformRequest.ts', import.meta.url), 'utf8');
    expect(source).not.toMatch(/from ['"].*routes\//);
  });
});
