import type { PlatformAdapter, TokenVerifyResult } from './platforms/base.js';
import type { AccountCredentialMode } from './accountExtraConfig.js';
import { lastPlatformRequestFailure, withPlatformRequestTimeout } from './platforms/platformRequest.js';
import { isCloudflareChallenge, isTokenExpiredError } from './alertRules.js';

export const ACCOUNT_VERIFY_TIMEOUT_MS = 10_000;
export const ACCOUNT_VERIFY_TIMEOUT_MESSAGE = '账户验证超时（10s），请检查站点网络或代理后重试';

export function formatAccountOperationError(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error || '请求失败');
  if (/mismatch|not match|不匹配|invalid user id|wrong user id/i.test(raw)) {
    return '平台用户 ID 与凭据不匹配（user id mismatch），请填写原站的用户 ID';
  }
  if (/new-api-user|missing user id|requires user id/i.test(raw)) {
    return '该站点需要平台用户 ID（New-Api-User），请填写原站的用户 ID';
  }
  if (/turnstile/i.test(raw)) return raw;
  if (isCloudflareChallenge(raw)) return '站点 Cloudflare 防护验证未通过，请检查代理或在浏览器登录后更新 Cookie';
  if (/shield|challenge|captcha|acw_sc__v2|var arg1|unexpected token.*</i.test(raw)) {
    return '站点防护验证未通过（shield challenge），请检查代理或在浏览器登录后更新 Cookie';
  }
  if (raw.includes('未登录且未提供 access token')) return `${raw}，请检查 Session / Cookie 是否完整`;
  if (isTokenExpiredError({ message: raw }) || /(?:session|cookie).*(?:invalid|expired|无效|过期)|未登录/i.test(raw)) {
    return '登录令牌无效或已过期，请重新登录原站并重新绑定 Session / Cookie / Access Token';
  }
  if (/fetch failed|ECONN|ENOTFOUND|EAI_AGAIN|ERR_TLS|ERR_SSL/i.test(raw)) {
    return '站点连接失败，请检查站点地址、服务器网络或代理';
  }
  if (/timeout|timed out|aborted/i.test(raw)) return '站点请求超时，请检查服务器网络或代理后重试';
  return raw;
}

export async function verifyAccountCredentials(
  adapter: PlatformAdapter, baseUrl: string, token: string, platformUserId?: number,
  credentialMode: AccountCredentialMode = 'auto',
): Promise<TokenVerifyResult> {
  try {
    return await withPlatformRequestTimeout(async () => {
      const result = await adapter.verifyToken(baseUrl, token, platformUserId, {
        sessionOnly: credentialMode === 'session', skipEnrichment: true,
      });
      if (result.tokenType === 'unknown' && lastPlatformRequestFailure()) throw lastPlatformRequestFailure();
      return result;
    }, ACCOUNT_VERIFY_TIMEOUT_MS, ACCOUNT_VERIFY_TIMEOUT_MESSAGE);
  } catch (error) {
    if (error instanceof Error && error.name === 'TimeoutError') throw error;
    throw new Error(formatAccountOperationError(error), { cause: error });
  }
}
