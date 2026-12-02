import { and, count, eq, gte, lt, sql } from 'drizzle-orm';
import { db, schema } from '../db/index.js';
import { getLocalDayRangeUtc, formatLocalDateTime, getResolvedTimeZone } from './localTimeService.js';
import { parseCheckinRewardAmount } from './checkinRewardParser.js';
import { estimateRewardWithTodayIncomeFallback } from './todayIncomeRewardService.js';

export type DailySummaryMetrics = {
  localDay: string;
  generatedAtLocal: string;
  timeZone: string;
  totalAccounts: number;
  activeAccounts: number;
  lowBalanceAccounts: number;
  checkinTotal: number;
  checkinSuccess: number;
  checkinSkipped: number;
  checkinFailed: number;
  proxyTotal: number;
  proxySuccess: number;
  proxyFailed: number;
  proxyTotalTokens: number;
  todaySpend: number;
  todayReward: number;
};

function round6(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

export async function collectDailySummaryMetrics(now = new Date()): Promise<DailySummaryMetrics> {
  const { localDay, startUtc, endUtc } = getLocalDayRangeUtc(now);

  const accounts = await db.select({
    id: schema.accounts.id,
    status: schema.accounts.status,
    balance: schema.accounts.balance,
    extraConfig: schema.accounts.extraConfig,
  }).from(schema.accounts)
    .innerJoin(schema.sites, eq(schema.accounts.siteId, schema.sites.id))
    .where(eq(schema.sites.status, 'active'))
    .all();

  const activeAccounts = accounts.filter((account) => account.status === 'active').length;
  const lowBalanceAccounts = accounts.filter((account) => (account.balance || 0) < 1).length;

  const todayCheckins = await db.select({
    accountId: schema.checkinLogs.accountId,
    status: schema.checkinLogs.status,
    reward: schema.checkinLogs.reward,
    message: schema.checkinLogs.message,
  }).from(schema.checkinLogs)
    .innerJoin(schema.accounts, eq(schema.checkinLogs.accountId, schema.accounts.id))
    .innerJoin(schema.sites, eq(schema.accounts.siteId, schema.sites.id))
    .where(and(
      gte(schema.checkinLogs.createdAt, startUtc),
      lt(schema.checkinLogs.createdAt, endUtc),
      eq(schema.sites.status, 'active'),
    ))
    .all();
  const checkinSkipped = todayCheckins.filter((checkin) => checkin.status === 'skipped').length;
  const checkinFailed = todayCheckins.filter((checkin) => checkin.status === 'failed').length;
  const checkinSuccess = todayCheckins.length - checkinSkipped - checkinFailed;

  const rewardByAccount: Record<number, number> = {};
  const successCountByAccount: Record<number, number> = {};
  const parsedRewardCountByAccount: Record<number, number> = {};
  for (const checkin of todayCheckins) {
    if (checkin.status !== 'success') continue;
    const accountId = checkin.accountId;
    successCountByAccount[accountId] = (successCountByAccount[accountId] || 0) + 1;
    const rewardValue = parseCheckinRewardAmount(checkin.reward) || parseCheckinRewardAmount(checkin.message);
    if (rewardValue <= 0) continue;
    rewardByAccount[accountId] = (rewardByAccount[accountId] || 0) + rewardValue;
    parsedRewardCountByAccount[accountId] = (parsedRewardCountByAccount[accountId] || 0) + 1;
  }

  const proxy = await db.select({
    total: count(),
    success: count(sql`case when ${schema.proxyLogs.status} = 'success' then 1 end`),
    failed: count(sql`case when ${schema.proxyLogs.status} = 'failed' then 1 end`),
    tokens: sql`coalesce(sum(${schema.proxyLogs.totalTokens}), 0)`.mapWith(Number),
    spend: sql`coalesce(sum(${schema.proxyLogs.estimatedCost}), 0)`.mapWith(Number),
  }).from(schema.proxyLogs)
    .innerJoin(schema.accounts, eq(schema.proxyLogs.accountId, schema.accounts.id))
    .innerJoin(schema.sites, eq(schema.accounts.siteId, schema.sites.id))
    .where(and(
      gte(schema.proxyLogs.createdAt, startUtc),
      lt(schema.proxyLogs.createdAt, endUtc),
      eq(schema.sites.status, 'active'),
    ))
    .get();

  const todayReward = accounts.reduce((sum, account) => sum + estimateRewardWithTodayIncomeFallback({
    day: localDay,
    successCount: successCountByAccount[account.id] || 0,
    parsedRewardCount: parsedRewardCountByAccount[account.id] || 0,
    rewardSum: rewardByAccount[account.id] || 0,
    extraConfig: account.extraConfig,
  }), 0);

  return {
    localDay,
    generatedAtLocal: formatLocalDateTime(now),
    timeZone: getResolvedTimeZone(),
    totalAccounts: accounts.length,
    activeAccounts,
    lowBalanceAccounts,
    checkinTotal: todayCheckins.length,
    checkinSuccess: Math.max(0, checkinSuccess),
    checkinSkipped,
    checkinFailed,
    proxyTotal: proxy.total,
    proxySuccess: proxy.success,
    proxyFailed: proxy.failed,
    proxyTotalTokens: proxy.tokens,
    todaySpend: round6(proxy.spend),
    todayReward: round6(todayReward),
  };
}

export function buildDailySummaryNotification(metrics: DailySummaryMetrics): { title: string; message: string } {
  const net = round6(metrics.todayReward - metrics.todaySpend);
  const title = `每日总结 ${metrics.localDay}`;
  const message = [
    `日期: ${metrics.localDay}`,
    `生成时间: ${metrics.generatedAtLocal} (${metrics.timeZone})`,
    '',
    `账号概览: 总计 ${metrics.totalAccounts} | 活跃 ${metrics.activeAccounts} | 低余额(<$1) ${metrics.lowBalanceAccounts}`,
    `签到统计: 总计 ${metrics.checkinTotal} | 成功 ${metrics.checkinSuccess} | 跳过 ${metrics.checkinSkipped} | 失败 ${metrics.checkinFailed}`,
    `代理统计: 总计 ${metrics.proxyTotal} | 成功 ${metrics.proxySuccess} | 失败 ${metrics.proxyFailed} | Tokens ${metrics.proxyTotalTokens.toLocaleString()}`,
    `费用统计: 支出 $${metrics.todaySpend.toFixed(6)} | 奖励 $${metrics.todayReward.toFixed(6)} | 净值 $${net.toFixed(6)}`,
  ].join('\n');
  return { title, message };
}
