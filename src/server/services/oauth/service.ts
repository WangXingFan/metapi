import { eq } from 'drizzle-orm';
import { db, schema } from '../../db/index.js';
import { mergeAccountExtraConfig } from '../accountExtraConfig.js';
import { buildOauthInfoFromAccount, buildStoredOauthStateFromAccount, getOauthInfoFromAccount } from './oauthAccount.js';
import { getOAuthProviderDefinition } from './providers.js';
import { resolveOauthAccountProxyUrl } from './requestProxy.js';

export async function refreshOauthAccessToken(accountId: number) {
  const account = await db.select().from(schema.accounts)
    .where(eq(schema.accounts.id, accountId))
    .get();
  if (!account) {
    throw new Error('oauth account not found');
  }
  const oauth = getOauthInfoFromAccount(account);
  if (!oauth?.refreshToken) {
    throw new Error('oauth refresh token missing');
  }
  const definition = getOAuthProviderDefinition(oauth.provider);
  if (!definition) {
    throw new Error(`unsupported oauth provider: ${oauth.provider}`);
  }

  const refreshed = await definition.refreshAccessToken({
    refreshToken: oauth.refreshToken,
    oauth: {
      projectId: oauth.projectId,
      providerData: oauth.providerData,
    },
    proxyUrl: await resolveOauthAccountProxyUrl({
      siteId: account.siteId,
      extraConfig: account.extraConfig,
    }),
  });
  const nextOauth = buildOauthInfoFromAccount(account, {
    provider: oauth.provider,
    accountId: refreshed.accountId || oauth.accountId,
    accountKey: refreshed.accountKey || oauth.accountKey || refreshed.accountId || oauth.accountId,
    email: refreshed.email || oauth.email,
    planType: refreshed.planType || oauth.planType,
    projectId: refreshed.projectId || oauth.projectId,
    refreshToken: refreshed.refreshToken || oauth.refreshToken,
    tokenExpiresAt: refreshed.tokenExpiresAt || oauth.tokenExpiresAt,
    idToken: refreshed.idToken || oauth.idToken,
    providerData: {
      ...(oauth.providerData || {}),
      ...(refreshed.providerData || {}),
    },
  });
  const extraConfig = mergeAccountExtraConfig(account.extraConfig, {
    credentialMode: 'session',
    oauth: buildStoredOauthStateFromAccount(account, nextOauth),
  });

  await db.update(schema.accounts).set({
    accessToken: refreshed.accessToken,
    oauthProvider: oauth.provider,
    oauthAccountKey: nextOauth.accountKey || nextOauth.accountId || null,
    oauthProjectId: nextOauth.projectId || null,
    extraConfig,
    status: 'active',
    updatedAt: new Date().toISOString(),
  }).where(eq(schema.accounts.id, accountId)).run();

  return {
    accountId,
    accessToken: refreshed.accessToken,
    accountKey: nextOauth.accountKey || nextOauth.accountId,
    extraConfig,
  };
}
