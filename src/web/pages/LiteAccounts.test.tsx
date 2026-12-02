import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { MemoryRouter } from 'react-router-dom';
import { ToastProvider } from '../components/Toast.js';
import LiteAccounts from './LiteAccounts.js';

const { apiMock } = vi.hoisted(() => ({
  apiMock: {
    getAccountsSnapshot: vi.fn(),
    getAccountCredentials: vi.fn(),
    getRuntimeSettings: vi.fn(),
    updateRuntimeSettings: vi.fn(),
    updateAccount: vi.fn(),
    refreshBalance: vi.fn(),
    getAccountUsage24h: vi.fn(),
    rebindAccountSession: vi.fn(),
  },
}));

vi.mock('../api.js', () => ({
  api: apiMock,
}));

async function flushMicrotasks() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

function collectText(node: ReactTestInstance): string {
  return (node.children || [])
    .map((child) => (typeof child === 'string' ? child : collectText(child)))
    .join('');
}

describe('LiteAccounts', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    apiMock.getAccountsSnapshot.mockResolvedValue({ accounts: [], sites: [] });
    apiMock.getAccountCredentials.mockResolvedValue({ id: 101, accessToken: 'session-secret-token', apiToken: null, platformUserId: 7788 });
    apiMock.getRuntimeSettings.mockResolvedValue({
      checkinScheduleMode: 'cron',
      checkinSpreadIntervalMinutes: 5,
    });
    apiMock.updateRuntimeSettings.mockResolvedValue({ success: true });
    apiMock.updateAccount.mockResolvedValue({ success: true });
    apiMock.refreshBalance.mockResolvedValue({ balance: 88 });
    apiMock.getAccountUsage24h.mockResolvedValue({ supported: true, spend: null });
    apiMock.rebindAccountSession.mockResolvedValue({ success: true });
  });

  it('saves the global checkin interval from the account page', async () => {
    let root!: ReactTestRenderer;
    try {
      await act(async () => {
        root = create(
          <MemoryRouter initialEntries={['/accounts']}>
            <ToastProvider>
              <LiteAccounts />
            </ToastProvider>
          </MemoryRouter>,
        );
      });
      await flushMicrotasks();

      const settingsButton = root.root.find((node) => (
        node.type === 'button'
        && typeof node.props.onClick === 'function'
        && collectText(node).trim() === '签到设置'
      ));

      await act(async () => {
        await settingsButton.props.onClick();
      });
      await flushMicrotasks();

      const intervalSelect = root.root.find((node) => (
        node.type === 'select'
        && node.props.value === '5'
      ));

      await act(async () => {
        intervalSelect.props.onChange({ target: { value: '10' } });
      });

      const saveButton = root.root.find((node) => (
        node.type === 'button'
        && typeof node.props.onClick === 'function'
        && collectText(node).trim() === '保存设置'
      ));

      await act(async () => {
        await saveButton.props.onClick();
      });
      await flushMicrotasks();

      expect(apiMock.updateRuntimeSettings).toHaveBeenCalledWith({
        checkinCron: '0 8 * * *',
        checkinScheduleMode: 'spread',
        checkinSpreadIntervalMinutes: 10,
      });
    } finally {
      root?.unmount();
    }
  });

  it('applies the site filter from the URL before the user manually selects a site', async () => {
    apiMock.getAccountsSnapshot.mockResolvedValue({
      sites: [
        { id: 1, name: 'Alpha Site', platform: 'openai' },
        { id: 2, name: 'Beta Site', platform: 'claude' },
      ],
      accounts: [
        {
          id: 101,
          username: 'Alpha Account',
          credentialMode: 'session',
          site: { id: 1, name: 'Alpha Site', url: 'https://alpha.example' },
        },
        {
          id: 202,
          username: 'Beta Account',
          credentialMode: 'session',
          site: { id: 2, name: 'Beta Site', url: 'https://beta.example' },
        },
      ],
    });

    let root!: ReactTestRenderer;
    try {
      await act(async () => {
        root = create(
          <MemoryRouter initialEntries={['/accounts?siteId=2']}>
            <ToastProvider>
              <LiteAccounts />
            </ToastProvider>
          </MemoryRouter>,
        );
      });
      await flushMicrotasks();

      const siteFilterSelect = root.root.find((node) => (
        node.type === 'select'
        && node.props.value === 2
      ));

      expect(siteFilterSelect).toBeTruthy();
      expect(collectText(root.root)).toContain('当前站点');
      expect(collectText(root.root)).toContain('Beta Site (claude)');
      expect(collectText(root.root)).toContain('Beta Account');
      expect(collectText(root.root)).not.toContain('Alpha Account');
    } finally {
      root?.unmount();
    }
  });

  it('updates checkin status locally without reloading the account snapshot', async () => {
    apiMock.getAccountsSnapshot.mockResolvedValue({
      sites: [{ id: 1, name: 'Alpha Site', platform: 'openai' }],
      accounts: [
        {
          id: 101,
          username: 'Alpha Account',
          credentialMode: 'session',
          checkinEnabled: true,
          capabilities: { canCheckin: true },
          site: { id: 1, name: 'Alpha Site', url: 'https://alpha.example' },
        },
      ],
    });

    let root!: ReactTestRenderer;
    try {
      await act(async () => {
        root = create(
          <MemoryRouter initialEntries={['/accounts']}>
            <ToastProvider>
              <LiteAccounts />
            </ToastProvider>
          </MemoryRouter>,
        );
      });
      await flushMicrotasks();

      const checkinButton = root.root.find((node) => (
        node.type === 'button'
        && typeof node.props.onClick === 'function'
        && collectText(node).trim() === '已开启'
      ));

      await act(async () => {
        await checkinButton.props.onClick();
      });
      await flushMicrotasks();

      expect(apiMock.updateAccount).toHaveBeenCalledWith(101, {
        checkinEnabled: false,
      });
      expect(apiMock.getAccountsSnapshot).toHaveBeenCalledTimes(1);
      expect(collectText(root.root)).toContain('已关闭');
    } finally {
      root?.unmount();
    }
  });

  it('shows the last 24h spend below the account balance', async () => {
    apiMock.getAccountsSnapshot.mockResolvedValue({
      sites: [{ id: 1, name: 'Alpha Site', platform: 'openai' }],
      accounts: [
        {
          id: 101,
          username: 'Alpha Account',
          credentialMode: 'session',
          balance: 42,
          todayReward: 3.5,
          last24hSpend: 1.25,
          canReadUsageLogs: true,
          site: { id: 1, name: 'Alpha Site', url: 'https://alpha.example' },
        },
        {
          id: 202,
          username: 'Beta Account',
          credentialMode: 'session',
          balance: 10,
          todayReward: 0,
          last24hSpend: 0,
          canReadUsageLogs: true,
          site: { id: 1, name: 'Alpha Site', url: 'https://alpha.example' },
        },
      ],
    });

    let root!: ReactTestRenderer;
    try {
      await act(async () => {
        root = create(
          <MemoryRouter initialEntries={['/accounts']}>
            <ToastProvider>
              <LiteAccounts />
            </ToastProvider>
          </MemoryRouter>,
        );
      });
      await flushMicrotasks();

      const text = collectText(root.root);
      expect(text).toContain('42.00+3.50近24h -1.25');
      expect(text).toContain('10.00');
      expect(text).toContain('近24h 0.00');
      expect(apiMock.getAccountUsage24h).not.toHaveBeenCalled();
      expect(text).not.toContain('+0.00');
      expect(text).not.toContain('-0.00');
    } finally {
      root?.unmount();
    }
  });

  it('refreshes one account balance without reloading the account snapshot', async () => {
    apiMock.getAccountsSnapshot.mockResolvedValue({
      sites: [{ id: 1, name: 'Alpha Site', platform: 'openai' }],
      accounts: [
        {
          id: 101,
          username: 'Alpha Account',
          credentialMode: 'session',
          balance: 42,
          capabilities: { canRefreshBalance: true },
          site: { id: 1, name: 'Alpha Site', url: 'https://alpha.example' },
        },
      ],
    });
    apiMock.refreshBalance.mockResolvedValue({ balance: 88.5, used: 6.25 });

    let root!: ReactTestRenderer;
    try {
      await act(async () => {
        root = create(
          <MemoryRouter initialEntries={['/accounts']}>
            <ToastProvider>
              <LiteAccounts />
            </ToastProvider>
          </MemoryRouter>,
        );
      });
      await flushMicrotasks();

      const refreshBalanceButton = root.root.find((node) => (
        node.type === 'button'
        && typeof node.props.onClick === 'function'
        && collectText(node).trim() === '刷新余额'
      ));

      await act(async () => {
        await refreshBalanceButton.props.onClick();
      });
      await flushMicrotasks();

      expect(apiMock.refreshBalance).toHaveBeenCalledWith(101);
      expect(apiMock.getAccountsSnapshot).toHaveBeenCalledTimes(1);
      const text = collectText(root.root);
      expect(text).toContain('88.50');
      expect(text).not.toContain('已用 6.25');
    } finally {
      root?.unmount();
    }
  });

  it('hydrates the 24h spend for usage-capable accounts', async () => {
    apiMock.getAccountsSnapshot.mockResolvedValue({
      sites: [{ id: 1, name: 'Alpha Site', platform: 'new-api' }],
      accounts: [
        {
          id: 101,
          username: 'Alpha Account',
          credentialMode: 'session',
          balance: 10,
          canReadUsageLogs: true,
          site: { id: 1, name: 'Alpha Site', url: 'https://alpha.example' },
        },
      ],
    });
    apiMock.getAccountUsage24h.mockResolvedValue({
      supported: true,
      spend: 2.5,
      startAt: '2026-11-12T12:00:00.000Z',
      endAt: '2026-11-13T12:00:00.000Z',
      fetchedAt: '2026-11-13T12:00:00.000Z',
    });

    let root!: ReactTestRenderer;
    try {
      await act(async () => {
        root = create(
          <MemoryRouter initialEntries={['/accounts']}>
            <ToastProvider>
              <LiteAccounts />
            </ToastProvider>
          </MemoryRouter>,
        );
      });
      await flushMicrotasks();
      await flushMicrotasks();

      expect(apiMock.getAccountUsage24h).toHaveBeenCalledWith(101);
      expect(collectText(root.root)).toContain('10.00近24h -2.50');
    } finally {
      root?.unmount();
    }
  });

  it('opens an account credential dialog with masked access token by default', async () => {
    apiMock.getAccountsSnapshot.mockResolvedValue({
      sites: [{ id: 1, name: 'Alpha Site', platform: 'newapi' }],
      accounts: [
        {
          id: 101,
          username: 'Alpha Account',
          credentialMode: 'session',
          extraConfig: JSON.stringify({ platformUserId: 7788 }),
          site: { id: 1, name: 'Alpha Site', url: 'https://alpha.example' },
        },
      ],
    });

    let root!: ReactTestRenderer;
    try {
      await act(async () => {
        root = create(
          <MemoryRouter initialEntries={['/accounts']}>
            <ToastProvider>
              <LiteAccounts />
            </ToastProvider>
          </MemoryRouter>,
        );
      });
      await flushMicrotasks();

      expect(collectText(root.root)).not.toContain('session-secret-token');

      const credentialsButton = root.root.find((node) => (
        node.type === 'button'
        && typeof node.props.onClick === 'function'
        && collectText(node).trim() === '查看凭据'
      ));

      await act(async () => {
        credentialsButton.props.onClick();
      });
      await flushMicrotasks();
      expect(apiMock.getAccountCredentials).toHaveBeenCalledWith(101);

      let text = collectText(root.root);
      expect(text).toContain('查看凭据');
      expect(text).toContain('平台用户 ID');
      expect(text).toContain('7788');
      expect(text).toContain('sess****oken');
      expect(text).not.toContain('session-secret-token');

      const revealButton = root.root.find((node) => (
        node.type === 'button'
        && typeof node.props.onClick === 'function'
        && collectText(node).trim() === '显示完整凭据'
      ));

      await act(async () => {
        revealButton.props.onClick();
      });

      text = collectText(root.root);
      expect(text).toContain('session-secret-token');
    } finally {
      root?.unmount();
    }
  });

  it('prefills the platform user ID when rebinding an expired session account', async () => {
    apiMock.getAccountsSnapshot.mockResolvedValue({
      sites: [{ id: 1, name: 'Alpha Site', platform: 'newapi' }],
      accounts: [
        {
          id: 101,
          username: 'Alpha Account',
          credentialMode: 'session',
          status: 'expired',
          extraConfig: JSON.stringify({ platformUserId: 7788 }),
          site: { id: 1, name: 'Alpha Site', url: 'https://alpha.example' },
        },
      ],
    });

    let root!: ReactTestRenderer;
    try {
      await act(async () => {
        root = create(
          <MemoryRouter initialEntries={['/accounts']}>
            <ToastProvider>
              <LiteAccounts />
            </ToastProvider>
          </MemoryRouter>,
        );
      });
      await flushMicrotasks();

      const rebindButton = root.root.find((node) => (
        node.type === 'button'
        && typeof node.props.onClick === 'function'
        && collectText(node).trim() === '重新绑定'
      ));

      await act(async () => {
        rebindButton.props.onClick();
      });

      const platformUserIdInput = root.root.find((node) => (
        node.type === 'input'
        && node.props.value === '7788'
      ));
      expect(platformUserIdInput).toBeTruthy();

      const tokenTextarea = root.root.find((node) => node.type === 'textarea');
      await act(async () => {
        tokenTextarea.props.onChange({ target: { value: 'new-session-token' } });
      });

      const saveButton = root.root.find((node) => (
        node.type === 'button'
        && typeof node.props.onClick === 'function'
        && collectText(node).trim() === '确认绑定'
      ));

      await act(async () => {
        await saveButton.props.onClick();
      });
      await flushMicrotasks();

      expect(apiMock.rebindAccountSession).toHaveBeenCalledWith(101, {
        accessToken: 'new-session-token',
        platformUserId: 7788,
      });
    } finally {
      root?.unmount();
    }
  });
});
