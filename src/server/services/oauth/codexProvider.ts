import { fetch } from 'undici';
import { config } from '../../config.js';
import { withExplicitProxyRequestInit } from '../siteProxy.js';
import type { OAuthProviderDefinition } from './providers.js';

export const CODEX_OAUTH_PROVIDER = 'codex';
export const CODEX_TOKEN_URL = 'https://auth.openai.com/oauth/token';
export const CODEX_CLIENT_ID = config.codexClientId;

function requireCodexClientId(): string {
  if (!CODEX_CLIENT_ID) {
    throw new Error('CODEX_CLIENT_ID is not configured');
  }
  return CODEX_CLIENT_ID;
}

type CodexJwtClaims = {
  email?: unknown;
  'https://api.openai.com/auth'?: {
    chatgpt_account_id?: unknown;
    chatgpt_plan_type?: unknown;
  };
};

export type CodexTokenExchangeResult = {
  accessToken: string;
  refreshToken: string;
  idToken: string;
  accountId?: string;
  email?: string;
  planType?: string;
  tokenExpiresAt: number;
};

function asTrimmedString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed || undefined;
}

function parseJwtClaims(token: string): CodexJwtClaims | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  try {
    const payload = JSON.parse(Buffer.from(parts[1] || '', 'base64url').toString('utf8')) as unknown;
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
    return payload as CodexJwtClaims;
  } catch {
    return null;
  }
}

function parseTokenResponsePayload(payload: unknown): CodexTokenExchangeResult {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new Error('codex token exchange returned invalid payload');
  }
  const body = payload as Record<string, unknown>;
  const accessToken = asTrimmedString(body.access_token);
  const refreshToken = asTrimmedString(body.refresh_token);
  const idToken = asTrimmedString(body.id_token);
  const expiresIn = typeof body.expires_in === 'number' && Number.isFinite(body.expires_in)
    ? Math.trunc(body.expires_in)
    : (typeof body.expires_in === 'string' ? Number.parseInt(body.expires_in.trim(), 10) : NaN);
  if (!accessToken || !refreshToken || !idToken || !Number.isFinite(expiresIn) || expiresIn <= 0) {
    throw new Error('codex token exchange response missing required fields');
  }
  const claims = parseJwtClaims(idToken);
  const accountId = asTrimmedString(claims?.['https://api.openai.com/auth']?.chatgpt_account_id);
  if (!accountId) {
    throw new Error('codex token exchange response missing chatgpt_account_id');
  }
  return {
    accessToken,
    refreshToken,
    idToken,
    accountId,
    email: asTrimmedString(claims?.email),
    planType: asTrimmedString(claims?.['https://api.openai.com/auth']?.chatgpt_plan_type),
    tokenExpiresAt: Date.now() + expiresIn * 1000,
  };
}

async function exchangeCodexToken(
  form: URLSearchParams,
  proxyUrl?: string | null,
): Promise<CodexTokenExchangeResult> {
  const response = await fetch(CODEX_TOKEN_URL, withExplicitProxyRequestInit(proxyUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
    },
    body: form.toString(),
  }));
  if (!response.ok) {
    const text = await response.text().catch(() => '');
    throw new Error(text || `codex token exchange failed with status ${response.status}`);
  }
  return parseTokenResponsePayload(await response.json());
}

export async function refreshCodexTokens(
  refreshToken: string,
  proxyUrl?: string | null,
): Promise<CodexTokenExchangeResult> {
  return exchangeCodexToken(new URLSearchParams({
    client_id: requireCodexClientId(),
    grant_type: 'refresh_token',
    refresh_token: refreshToken,
    scope: 'openid profile email',
  }), proxyUrl);
}

export const codexOauthProvider: OAuthProviderDefinition = {
  provider: CODEX_OAUTH_PROVIDER,
  refreshAccessToken: async ({ refreshToken, proxyUrl }) => {
    const refreshed = await refreshCodexTokens(refreshToken, proxyUrl);
    return {
      accessToken: refreshed.accessToken,
      refreshToken: refreshed.refreshToken,
      tokenExpiresAt: refreshed.tokenExpiresAt,
      email: refreshed.email,
      accountId: refreshed.accountId,
      accountKey: refreshed.accountId,
      planType: refreshed.planType,
      idToken: refreshed.idToken,
    };
  },
};
