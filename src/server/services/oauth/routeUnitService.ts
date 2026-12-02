import { eq, inArray } from 'drizzle-orm';
import { db, schema } from '../../db/index.js';

export type OAuthRouteUnitMemberDetail = {
  member: typeof schema.oauthRouteUnitMembers.$inferSelect;
  unit: typeof schema.oauthRouteUnits.$inferSelect;
  account: typeof schema.accounts.$inferSelect;
  site: typeof schema.sites.$inferSelect;
};

function uniquePositiveIds(accountIds: number[]): number[] {
  return Array.from(new Set(
    accountIds
      .filter((id) => Number.isFinite(id) && id > 0)
      .map((id) => Math.trunc(id)),
  ));
}

export async function listOauthRouteUnitMembersByUnitIds(unitIds: number[]): Promise<Map<number, OAuthRouteUnitMemberDetail[]>> {
  const normalizedUnitIds = uniquePositiveIds(unitIds);
  if (normalizedUnitIds.length === 0) return new Map();

  const rows = await db.select()
    .from(schema.oauthRouteUnitMembers)
    .innerJoin(schema.oauthRouteUnits, eq(schema.oauthRouteUnitMembers.unitId, schema.oauthRouteUnits.id))
    .innerJoin(schema.accounts, eq(schema.oauthRouteUnitMembers.accountId, schema.accounts.id))
    .innerJoin(schema.sites, eq(schema.accounts.siteId, schema.sites.id))
    .where(inArray(schema.oauthRouteUnitMembers.unitId, normalizedUnitIds))
    .all();

  const result = new Map<number, OAuthRouteUnitMemberDetail[]>();
  for (const row of rows) {
    if (!result.has(row.oauth_route_unit_members.unitId)) {
      result.set(row.oauth_route_unit_members.unitId, []);
    }
    result.get(row.oauth_route_unit_members.unitId)!.push({
      member: row.oauth_route_unit_members,
      unit: row.oauth_route_units,
      account: row.accounts,
      site: row.sites,
    });
  }

  for (const members of result.values()) {
    members.sort((left, right) => (
      (left.member.sortOrder ?? 0) - (right.member.sortOrder ?? 0)
      || left.member.id - right.member.id
    ));
  }

  return result;
}

export async function listEnabledOauthRouteUnitsWithMembers(): Promise<Array<{
  unit: typeof schema.oauthRouteUnits.$inferSelect;
  members: OAuthRouteUnitMemberDetail[];
}>> {
  const units = await db.select().from(schema.oauthRouteUnits)
    .where(eq(schema.oauthRouteUnits.enabled, true))
    .all();
  if (units.length === 0) return [];

  const membersByUnitId = await listOauthRouteUnitMembersByUnitIds(units.map((unit) => unit.id));
  return units.map((unit) => ({
    unit,
    members: membersByUnitId.get(unit.id) || [],
  }));
}
