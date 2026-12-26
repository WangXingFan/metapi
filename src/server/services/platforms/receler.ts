import {
  BasePlatformAdapter,
  type BalanceInfo,
  type CheckinResult,
  type UserInfo,
} from './base.js';
import { detectPlatformByUrlHint } from '../../../shared/platformIdentity.js';
import { stripTrailingSlashes } from '../urlNormalization.js';

const DEFAULT_TIMEOUT_MS = 30_000;
const INVALID_CHECKIN_STATUS_MESSAGE = 'Receler 签到状态响应无效';

type RecelerUser = {
  userId?: number;
  username?: string;
  displayName?: string;
  role?: number;
  credits?: number;
};

type RecelerSessionResponse = {
  user?: RecelerUser;
  message?: string;
  error?: string;
};

type RecelerCheckinStatus = {
  checkedInToday?: boolean;
  dailyCheckinEnabled?: boolean;
};

type RecelerAccountResponse = {
  user?: RecelerUser;
  checkin?: RecelerCheckinStatus;
  message?: string;
  error?: string;
};

type RecelerCheckinResponse = {
  ok?: boolean;
  alreadyCheckedIn?: boolean;
  awarded?: number;
  balance?: number;
  message?: string;
  error?: string;
};

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function responseMessage(response: { message?: string; error?: string }, fallback: string): string {
  return response.error?.trim() || response.message?.trim() || fallback;
}

function errorPayload(error: unknown): RecelerCheckinResponse | null {
  const message = errorMessage(error);
  const start = message.indexOf('{');
  if (start < 0) return null;
  try {
    const parsed = JSON.parse(message.slice(start)) as unknown;
    return parsed && typeof parsed === 'object' ? parsed as RecelerCheckinResponse : null;
  } catch {
    return null;
  }
}

function creditsValue(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new Error('Receler 返回无效的积分余额');
  }
  return value;
}

export class RecelerAdapter extends BasePlatformAdapter {
  readonly platformName = 'receler';

  async detect(url: string): Promise<boolean> {
    return detectPlatformByUrlHint(url) === this.platformName;
  }

  override async login(_baseUrl: string, _username: string, _password: string) {
    return {
      success: false as const,
      message: 'Receler Studio 登录需要网页验证，请先在原站登录后导入 Session / Cookie',
    };
  }

  override async getUserInfo(baseUrl: string, accessToken: string): Promise<UserInfo | null> {
    try {
      const user = await this.getProfile(baseUrl, accessToken);
      const username = user.username?.trim() || user.displayName?.trim();
      if (!username) return null;
      const role = typeof user.role === 'number' && Number.isFinite(user.role) ? user.role : undefined;
      return {
        username,
        displayName: user.displayName?.trim() || username,
        ...(role !== undefined ? { role } : {}),
      };
    } catch {
      return null;
    }
  }

  async getBalance(baseUrl: string, accessToken: string): Promise<BalanceInfo> {
    const user = await this.getProfile(baseUrl, accessToken);
    const balance = creditsValue(user.credits);
    return { balance, used: 0, quota: balance };
  }

  async checkin(baseUrl: string, accessToken: string): Promise<CheckinResult> {
    try {
      const status = await this.getCheckinStatus(baseUrl, accessToken);
      if (status.dailyCheckinEnabled === false) {
        return { success: false, message: 'Receler 未开启每日签到' };
      }
      if (status.checkedInToday === true) {
        return { success: false, message: '今日已签到' };
      }
      if (status.checkedInToday !== false) {
        return { success: false, message: INVALID_CHECKIN_STATUS_MESSAGE };
      }

      const response = await this.fetchJson<RecelerCheckinResponse>(
        `${stripTrailingSlashes(baseUrl)}/api/nova/studio/checkin`,
        {
          method: 'POST',
          headers: this.authHeaders(accessToken),
          signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS),
        },
      );
      if (response.ok !== true) {
        if (response.alreadyCheckedIn === true) {
          return { success: false, message: '今日已签到' };
        }
        return { success: false, message: responseMessage(response, 'Receler 签到失败') };
      }
      const reward = response.awarded;
      if (typeof reward === 'number' && Number.isFinite(reward) && reward >= 0) {
        return {
          success: true,
          message: `签到成功，获得 ${reward} 积分`,
          reward: `${reward} 积分`,
        };
      }
      return { success: true, message: '签到成功' };
    } catch (error) {
      const payload = errorPayload(error);
      if (payload?.alreadyCheckedIn === true || /alreadyCheckedIn|已经签过到|今日已签到/.test(errorMessage(error))) {
        return { success: false, message: '今日已签到' };
      }
      return {
        success: false,
        message: payload
          ? (payload.message?.trim() || payload.error?.trim() || 'Receler 签到失败')
          : errorMessage(error),
      };
    }
  }

  async getModels(): Promise<string[]> {
    return [];
  }

  private async getProfile(baseUrl: string, accessToken: string): Promise<RecelerUser> {
    const response = await this.fetchJson<RecelerSessionResponse>(
      `${stripTrailingSlashes(baseUrl)}/api/nova/me`,
      {
        headers: this.authHeaders(accessToken),
        signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS),
      },
    );
    if (!response?.user) {
      throw new Error(responseMessage(response ?? {}, 'Receler 账户信息响应无效'));
    }
    return response.user;
  }

  private async getCheckinStatus(baseUrl: string, accessToken: string): Promise<RecelerCheckinStatus> {
    const response = await this.fetchJson<RecelerAccountResponse>(
      `${stripTrailingSlashes(baseUrl)}/api/nova/studio/account?limit=1`,
      {
        headers: this.authHeaders(accessToken),
        signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS),
      },
    );
    if (!response?.checkin) {
      throw new Error(responseMessage(response ?? {}, INVALID_CHECKIN_STATUS_MESSAGE));
    }
    return response.checkin;
  }

  private authHeaders(accessToken: string): Record<string, string> {
    const token = accessToken.trim().replace(/^cookie\s*:\s*/i, '').trim();
    if (!token) throw new Error('Receler Session / Cookie 不能为空');
    return { Cookie: token.includes('=') ? token : `receler_session=${token}` };
  }
}
