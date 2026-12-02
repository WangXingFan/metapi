import { sql } from 'drizzle-orm';
import { runtimeDbDialect, schema } from './index.js';

/** Replace the specified top-level fields on the current row in the same UPDATE. */
export function patchAccountExtraConfig(fields: Record<string, unknown>) {
  const column = schema.accounts.extraConfig;
  if (runtimeDbDialect === 'postgres') {
    return sql`(case when jsonb_typeof(${column}) = 'object' then ${column} else '{}'::jsonb end) || ${JSON.stringify(fields)}::jsonb`;
  }
  const mysql = runtimeDbDialect === 'mysql';
  const base = mysql
    ? sql`case when json_type(${column}) = 'OBJECT' then ${column} else json_object() end`
    : sql`case when json_valid(${column}) then case when json_type(${column}) = 'object' then ${column} else '{}' end else '{}' end`;
  const args = Object.entries(fields).map(([key, value]) => {
    const encoded = JSON.stringify(value);
    return mysql
      ? sql`${'$.' + key}, cast(${encoded} as json)`
      : sql`${'$.' + key}, json(${encoded})`;
  });
  return sql`json_set(${base}, ${sql.join(args, sql`, `)})`;
}
