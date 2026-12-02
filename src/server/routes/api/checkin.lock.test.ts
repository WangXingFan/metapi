import Fastify from 'fastify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const checkinAllMock = vi.fn();
const checkinAccountMock = vi.fn();
const getSpreadCheckinStatusMock = vi.fn();
const isSpreadCheckinActiveMock = vi.fn();
const isSpreadCheckinStoppedTodayMock = vi.fn();
const startSpreadCheckinNowMock = vi.fn();
const stopSpreadCheckinTodayMock = vi.fn();

vi.mock('../../services/checkinService.js', () => ({
  checkinAll: (...args: unknown[]) => checkinAllMock(...args),
  checkinAccount: (...args: unknown[]) => checkinAccountMock(...args),
}));

vi.mock('../../services/checkinScheduler.js', () => ({
  CHECKIN_SPREAD_START_CRON: '0 8 * * *',
  getSpreadCheckinStatus: (...args: unknown[]) => getSpreadCheckinStatusMock(...args),
  isSpreadCheckinActive: (...args: unknown[]) => isSpreadCheckinActiveMock(...args),
  isSpreadCheckinStoppedToday: () => isSpreadCheckinStoppedTodayMock(),
  startSpreadCheckinNow: (...args: unknown[]) => startSpreadCheckinNowMock(...args),
  stopSpreadCheckinToday: (...args: unknown[]) => stopSpreadCheckinTodayMock(...args),
  updateCheckinSchedule: vi.fn(),
}));

vi.mock('../../db/index.js', () => {
  const insertChain = {
    values: () => insertChain,
    onConflictDoUpdate: () => insertChain,
    run: () => ({ changes: 1 }),
  };

  const queryChain = {
    where: () => queryChain,
    all: () => [],
    limit: () => queryChain,
    offset: () => queryChain,
    orderBy: () => queryChain,
    innerJoin: () => queryChain,
    from: () => queryChain,
  };

  return {
    db: {
      insert: () => insertChain,
      select: () => queryChain,
    },
    runtimeDbDialect: 'sqlite',
    hasProxyLogStreamTimingColumns: async () => false,
    schema: {
      settings: { key: 'key' },
      checkinLogs: { accountId: 'accountId', createdAt: 'createdAt' },
      accounts: { id: 'id' },
      events: { id: 'id' },
    },
  };
});

describe('POST /api/checkin/trigger background task dedupe', () => {
  beforeEach(async () => {
    checkinAllMock.mockReset();
    checkinAccountMock.mockReset();
    getSpreadCheckinStatusMock.mockReset();
    isSpreadCheckinActiveMock.mockReset();
    startSpreadCheckinNowMock.mockReset();
    stopSpreadCheckinTodayMock.mockReset();
    checkinAccountMock.mockResolvedValue({ success: true, message: 'ok' });
    getSpreadCheckinStatusMock.mockResolvedValue({
      mode: 'spread',
      active: false,
      running: false,
      waiting: false,
      intervalMinutes: 5,
      eligibleCount: 0,
      completedCount: 0,
      pendingCount: 0,
      progressPercent: 0,
    });
    isSpreadCheckinActiveMock.mockReturnValue(false);
    isSpreadCheckinStoppedTodayMock.mockReturnValue(false);
    startSpreadCheckinNowMock.mockResolvedValue({ started: true, reused: false });
    const { __resetBackgroundTasksForTests } = await import('../../services/backgroundTaskService.js');
    __resetBackgroundTasksForTests();
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('reports that today is stopped without starting another task', async () => {
    isSpreadCheckinStoppedTodayMock.mockReturnValue(true);
    const { checkinRoutes } = await import('./checkin.js');
    const app = Fastify();
    await app.register(checkinRoutes);
    const res = await app.inject({ method: 'POST', url: '/api/checkin/trigger' });
    expect(res.statusCode).toBe(409);
    expect(res.json().message).toContain('明天 08:00');
    expect(startSpreadCheckinNowMock).not.toHaveBeenCalled();
    await app.close();
  });

  it('reuses the same background task while spread checkin startup is already running', async () => {
    let resolveFirst: (value: { started: boolean; reused: boolean }) => void = () => {};
    const firstRun = new Promise<{ started: boolean; reused: boolean }>((resolve) => {
      resolveFirst = resolve;
    });
    startSpreadCheckinNowMock.mockImplementation(() => firstRun);

    const { checkinRoutes } = await import('./checkin.js');
    const app = Fastify();
    await app.register(checkinRoutes);

    const firstResponse = await app.inject({ method: 'POST', url: '/api/checkin/trigger' });
    expect(firstResponse.statusCode).toBe(202);
    const firstBody = firstResponse.json() as { success: boolean; queued: boolean; jobId: string };
    expect(firstBody.success).toBe(true);
    expect(firstBody.queued).toBe(true);
    expect(typeof firstBody.jobId).toBe('string');
    expect(firstBody.jobId.length).toBeGreaterThan(10);

    const secondResponse = await app.inject({ method: 'POST', url: '/api/checkin/trigger' });
    expect(secondResponse.statusCode).toBe(202);
    const secondBody = secondResponse.json() as { reused: boolean; jobId: string };
    expect(secondBody.reused).toBe(true);
    expect(secondBody.jobId).toBe(firstBody.jobId);
    expect(startSpreadCheckinNowMock).toHaveBeenCalledTimes(1);

    resolveFirst({ started: true, reused: false });
    await new Promise((resolve) => setTimeout(resolve, 20));
    await app.close();
  });

  it('does not restart an active spread checkin queue', async () => {
    isSpreadCheckinActiveMock.mockReturnValue(true);
    const { checkinRoutes } = await import('./checkin.js');
    const app = Fastify();
    await app.register(checkinRoutes);

    const response = await app.inject({ method: 'POST', url: '/api/checkin/trigger' });

    expect(response.statusCode).toBe(202);
    expect(response.json()).toEqual(expect.objectContaining({
      success: true,
      queued: true,
      reused: true,
      message: '错峰签到队列执行中，请稍后查看签到日志',
    }));
    expect(startSpreadCheckinNowMock).not.toHaveBeenCalled();
    await app.close();
  });

  it('stops only today spread queue and keeps tomorrow 08:00 spread schedule', async () => {
    const { config } = await import('../../config.js');
    const originalMode = config.checkinScheduleMode;
    const originalCron = config.checkinCron;
    config.checkinScheduleMode = 'spread';
    config.checkinCron = '0 8 * * *';
    const { checkinRoutes } = await import('./checkin.js');
    const schedulerModule = await import('../../services/checkinScheduler.js');
    const app = Fastify();
    await app.register(checkinRoutes);

    const response = await app.inject({ method: 'POST', url: '/api/checkin/stop' });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual(expect.objectContaining({
      success: true,
      status: 'stopped',
      mode: 'spread',
      cron: '0 8 * * *',
    }));
    expect(stopSpreadCheckinTodayMock).toHaveBeenCalledTimes(1);
    expect((schedulerModule as any).updateCheckinSchedule).not.toHaveBeenCalled();
    config.checkinScheduleMode = originalMode;
    config.checkinCron = originalCron;
    await app.close();
  });

  it('accepts the legacy cron-only schedule payload', async () => {
    const { checkinRoutes } = await import('./checkin.js');
    const schedulerModule = await import('../../services/checkinScheduler.js');
    const app = Fastify();
    await app.register(checkinRoutes);

    const response = await app.inject({
      method: 'PUT',
      url: '/api/checkin/schedule',
      payload: { cron: '0 8 * * *' },
    });

    expect(response.statusCode).toBe(200);
    expect((schedulerModule as any).updateCheckinSchedule).toHaveBeenCalledWith({
      mode: 'cron',
      cronExpr: '0 8 * * *',
      intervalHours: undefined,
      spreadIntervalMinutes: undefined,
    });
    await app.close();
  });

  it('accepts spread schedule payload with fixed 08:00 start', async () => {
    const { checkinRoutes } = await import('./checkin.js');
    const schedulerModule = await import('../../services/checkinScheduler.js');
    const app = Fastify();
    await app.register(checkinRoutes);

    const response = await app.inject({
      method: 'PUT',
      url: '/api/checkin/schedule',
      payload: { mode: 'spread', cron: '5 9 * * *', spreadIntervalMinutes: 3 },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual(expect.objectContaining({
      success: true,
      mode: 'spread',
      cron: '0 8 * * *',
      spreadIntervalMinutes: 3,
    }));
    expect((schedulerModule as any).updateCheckinSchedule).toHaveBeenCalledWith({
      mode: 'spread',
      cronExpr: '0 8 * * *',
      intervalHours: undefined,
      spreadIntervalMinutes: 3,
    });
    await app.close();
  });

  it('returns spread checkin queue status', async () => {
    getSpreadCheckinStatusMock.mockResolvedValue({
      mode: 'spread',
      active: true,
      running: false,
      waiting: true,
      intervalMinutes: 5,
      nextRunAt: '2026-04-25T08:05:00.000Z',
      currentAccount: null,
      lastAccount: { id: 12, username: 'demo', siteName: 'Site' },
      eligibleCount: 3,
      completedCount: 1,
      pendingCount: 2,
      progressPercent: 33,
    });
    const { checkinRoutes } = await import('./checkin.js');
    const app = Fastify();
    await app.register(checkinRoutes);

    const response = await app.inject({ method: 'GET', url: '/api/checkin/status' });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual(expect.objectContaining({
      mode: 'spread',
      active: true,
      waiting: true,
      completedCount: 1,
      pendingCount: 2,
      progressPercent: 33,
    }));
    expect(getSpreadCheckinStatusMock).toHaveBeenCalledTimes(1);
    await app.close();
  });
});
