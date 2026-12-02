import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { DailySummaryMetrics } from './dailySummaryService.js';
import { getLocalDayRangeUtc } from './localTimeService.js';

describe('dailySummaryService', () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'metapi-daily-summary-'));
  let summary: typeof import('./dailySummaryService.js');
  let database: typeof import('../db/index.js');

  beforeAll(async () => {
    vi.stubEnv('DB_TYPE', 'sqlite');
    vi.stubEnv('DB_URL', join(dataDir, 'hub.db'));
    await import('../db/migrate.js');
    database = await import('../db/index.js');
    summary = await import('./dailySummaryService.js');
  });

  afterAll(async () => {
    await database?.closeDbConnections();
    vi.unstubAllEnvs();
    rmSync(dataDir, { recursive: true, force: true });
  });

  it('summarizes only the local day and active sites, including days without proxy logs', async () => {
    const { db, schema } = database;
    const now = new Date(2026, 1, 27, 12);
    const { startUtc, endUtc } = getLocalDayRangeUtc(now);
    expect(await summary.collectDailySummaryMetrics(now)).toMatchObject({
      proxyTotal: 0, proxySuccess: 0, proxyFailed: 0, proxyTotalTokens: 0, todaySpend: 0,
    });
    await db.insert(schema.sites).values([
      { id: 1, name: 'Active', url: 'https://active.test', platform: 'new-api' },
      { id: 2, name: 'Disabled', url: 'https://disabled.test', platform: 'new-api', status: 'disabled' },
    ]).run();
    await db.insert(schema.accounts).values([
      { id: 1, siteId: 1, accessToken: 'a' },
      { id: 2, siteId: 2, accessToken: 'b' },
    ]).run();
    await db.insert(schema.checkinLogs).values([
      { accountId: 1, createdAt: startUtc, status: 'success', reward: '0.25' },
      { accountId: 2, createdAt: startUtc, status: 'success', reward: '20' },
    ]).run();
    await db.insert(schema.proxyLogs).values([
      { accountId: 1, createdAt: startUtc, status: 'success', totalTokens: 10, estimatedCost: 0.015 },
      { accountId: 1, createdAt: startUtc, status: 'failed', totalTokens: 2, estimatedCost: 0.002 },
      { accountId: 1, createdAt: startUtc, status: 'retried' },
      { accountId: 2, createdAt: startUtc, status: 'success', totalTokens: 40, estimatedCost: 8 },
      { accountId: 1, createdAt: endUtc, status: 'success', totalTokens: 50, estimatedCost: 9 },
    ]).run();
    expect(await summary.collectDailySummaryMetrics(now)).toMatchObject({
      totalAccounts: 1, activeAccounts: 1, lowBalanceAccounts: 1,
      checkinTotal: 1, checkinSuccess: 1, todayReward: 0.25,
      proxyTotal: 3, proxySuccess: 1, proxyFailed: 1, proxyTotalTokens: 12, todaySpend: 0.017,
    });
  });

  it('builds readable daily summary notification text', () => {
    const metrics: DailySummaryMetrics = {
      localDay: '2026-02-27',
      generatedAtLocal: '2026-02-27 23:58:00',
      timeZone: 'Asia/Shanghai',
      totalAccounts: 10,
      activeAccounts: 8,
      lowBalanceAccounts: 2,
      checkinTotal: 7,
      checkinSuccess: 5,
      checkinSkipped: 1,
      checkinFailed: 1,
      proxyTotal: 120,
      proxySuccess: 114,
      proxyFailed: 6,
      proxyTotalTokens: 987654,
      todaySpend: 12.345678,
      todayReward: 3.210987,
    };

    const { title, message } = summary.buildDailySummaryNotification(metrics);
    expect(title).toBe('每日总结 2026-02-27');
    expect(message).toContain('生成时间: 2026-02-27 23:58:00 (Asia/Shanghai)');
    expect(message).toContain('签到统计: 总计 7 | 成功 5 | 跳过 1 | 失败 1');
    expect(message).toContain('代理统计: 总计 120 | 成功 114 | 失败 6');
    expect(message).toContain('费用统计: 支出 $12.345678 | 奖励 $3.210987 | 净值 $-9.134691');
  });
});
