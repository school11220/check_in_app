import type { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';

// PostgreSQL merges only the supplied top-level sections under its row lock.
// A branding save cannot overwrite scanner secrets, event controls or other
// sections read before another administrator changed them.
export async function patchSiteSettings(patch: Record<string, unknown>, db: Pick<Prisma.TransactionClient, '$queryRaw'> = prisma) {
  const json = JSON.stringify(patch);
  const rows = await db.$queryRaw<Array<{ settings: Record<string, unknown> }>>`
    INSERT INTO "SiteConfig" ("id", "settings", "createdAt", "updatedAt")
    VALUES ('default', ${json}::jsonb, NOW(), NOW())
    ON CONFLICT ("id") DO UPDATE SET "settings" = "SiteConfig"."settings" || EXCLUDED."settings", "updatedAt" = NOW()
    RETURNING "settings"`;
  return rows[0].settings;
}
