import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { getSession } from '@/lib/auth';
import { patchSiteSettings } from '@/lib/site-settings';

const festival = z.object({ id: z.string().min(1).max(100), name: z.string().trim().min(1).max(200), description: z.string().max(5000), startDate: z.string().max(50), endDate: z.string().max(50), eventIds: z.array(z.string().max(200)).max(500), isActive: z.boolean() });
const mutation = z.discriminatedUnion('action', [z.object({ action: z.literal('add'), festival }), z.object({ action: z.literal('update'), id: z.string(), data: festival.omit({ id: true }).partial() }), z.object({ action: z.literal('delete'), id: z.string() })]);
export async function POST(request: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
  if (session.user.role !== 'ADMIN') return NextResponse.json({ error: 'Admin permission required' }, { status: 403 });
  const body = mutation.safeParse(await request.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: 'Invalid festival' }, { status: 400 });
  const festivals = await prisma.$transaction(async tx => {
    await tx.$executeRaw`INSERT INTO "SiteConfig" ("id", "settings", "createdAt", "updatedAt") VALUES ('default', '{}'::jsonb, NOW(), NOW()) ON CONFLICT ("id") DO NOTHING`;
    const rows = await tx.$queryRaw<Array<{ settings: { festivals?: z.infer<typeof festival>[] } }>>`SELECT "settings" FROM "SiteConfig" WHERE "id" = 'default' FOR UPDATE`;
    const current = Array.isArray(rows[0].settings.festivals) ? rows[0].settings.festivals : [];
    const action = body.data;
    const next = action.action === 'add' ? [...current.filter(item => item.id !== action.festival.id), action.festival]
      : action.action === 'update' ? current.map(item => item.id === action.id ? { ...item, ...action.data } : item) : current.filter(item => item.id !== action.id);
    await patchSiteSettings({ festivals: next }, tx);
    return next;
  });
  return NextResponse.json({ success: true, festivals });
}
