import assert from 'node:assert/strict';
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { NextRequest } from 'next/server';
import { resolveAppAccess } from '../lib/app-access';
import { resolveRole } from '../lib/clerk-role-utils';

const nativeRequire = createRequire(import.meta.url);
function load(file: string, mocks: Record<string, unknown>, cache = new Map<string, any>()): any {
  const path = resolve(file);
  if (cache.has(path)) return cache.get(path);
  const loadedModule = { exports: {} };
  cache.set(path, loadedModule.exports);
  const code = ts.transpileModule(readFileSync(path, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true } }).outputText;
  runInNewContext(code, { module: loadedModule, exports: loadedModule.exports, Buffer, process, crypto: globalThis.crypto, URL, Date, console: { ...console, error: () => {} }, require: (name: string) => {
    if (Object.hasOwn(mocks, name)) return mocks[name];
    if (name.startsWith('@/') || name.startsWith('.')) {
      const target = name.startsWith('@/') ? resolve(name.slice(2)) : resolve(dirname(path), name);
      return load(existsSync(`${target}.ts`) ? `${target}.ts` : `${target}/index.ts`, mocks, cache);
    }
    return nativeRequire(name);
  } });
  return loadedModule.exports;
}
const request = (body: unknown) => new NextRequest('https://eventhub.example/api/test', { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } });
async function main() {
  const stored = { role: 'ADMIN', assignedEventIds: ['event'], isActive: true };
  assert.equal(resolveAppAccess({}, stored).role, 'ADMIN');
  assert.deepEqual(resolveAppAccess({}, stored).assignedEventIds, ['event']);
  assert.equal(resolveAppAccess({ role: 'UNAUTHORIZED' }, stored).role, 'UNAUTHORIZED');
  assert.equal(resolveAppAccess({ role: 'ADMIN' }, { ...stored, isActive: false }).role, 'UNAUTHORIZED');
  assert.equal(resolveAppAccess({}, null).role, 'UNAUTHORIZED');
  assert.equal(resolveRole('org:admin', 'SCANNER'), 'SCANNER');
  assert.equal(resolveRole('org:admin', undefined), 'UNAUTHORIZED');

  let upsert: any;
  await load('lib/user-sync.ts', { '@clerk/nextjs/server': {}, '@/lib/prisma': { prisma: { user: { upsert: async (args: any) => { upsert = args; return stored; } } } } }).upsertUserFromClerk({ id: 'u', emailAddresses: [{ emailAddress: 'a@example.com' }], publicMetadata: {} });
  assert.equal('isActive' in upsert.update, false, 'profile refresh cannot reactivate a disabled account');
  assert.equal('role' in upsert.update, false, 'missing metadata cannot erase database permissions');
  assert.equal('assignedEventIds' in upsert.update, false);
  const auth = load('lib/auth.ts', { '@clerk/nextjs/server': { auth: async () => ({ userId: 'u' }) }, '@/lib/app-user': { getAppUser: async () => { throw Error('database unavailable'); } } });
  assert.equal(await auth.getSession(), null, 'failed sync must never fall back to Clerk metadata');

  const forbiddenDb = new Proxy({}, { get: () => { throw Error('Unauthenticated request accessed database'); } });
  const authMock = { getSession: async () => null, hasRole: () => false, hasEventAccess: () => false, ADMIN_ROLES: ['ADMIN'], ORGANIZER_ROLES: ['ADMIN', 'ORGANIZER'], CHECKIN_ROLES: ['ADMIN', 'ORGANIZER', 'SCANNER'] };
  const mocks = { '@/lib/prisma': { prisma: forbiddenDb }, '@/lib/auth': authMock, '@/lib/rate-limit': { enforceRateLimit: async () => null, consumeReplayNonce: async () => true }, '@clerk/nextjs/server': { auth: async () => ({ userId: null }) } };
  const adminRoutes = readdirSync('app/api/admin', { recursive: true }).filter(file => String(file).endsWith('route.ts')).map(file => [`app/api/admin/${file}`, ['GET', 'POST', 'PUT', 'PATCH', 'DELETE']] as const);
  for (const [path, methods] of [
    ...adminRoutes,
    ['app/api/admin/dashboard/route.ts', ['GET']], ['app/api/admin/clerk-users/route.ts', ['GET', 'POST', 'PATCH', 'DELETE']],
    ['app/api/admin/invitations/route.ts', ['GET', 'POST', 'DELETE']], ['app/api/checkin/route.ts', ['GET', 'POST']],
    ['app/api/checkin/bulk/route.ts', ['POST']], ['app/api/events/route.ts', ['POST']], ['app/api/settings/route.ts', ['PUT']],
  ] as const) {
    if (!existsSync(path)) continue;
    const route = load(path, mocks);
    for (const method of methods) if (route[method]) {
      const response = await route[method](method === 'GET' ? new NextRequest('https://eventhub.example/api/test') : request({}), { params: Promise.resolve({ id: 'test' }) });
      assert.ok([401, 403].includes(response.status), `${method} ${path} must reject unauthenticated requests; got ${response.status}`);
    }
  }

  let receipt: any = null, increments = 0;
  const ticket: any = { id: 'ticket', eventId: 'event', status: 'pending', grossAmount: 1000, discountAmount: 100, token: null, razorpayPaymentId: null };
  const tx = { $queryRaw: async () => [], ticket: { findMany: async () => [{ ...ticket }], updateMany: async ({ data }: any) => { Object.assign(ticket, data); return { count: 1 }; } }, paymentSettlement: { findFirst: async () => receipt, create: async ({ data }: any) => { receipt = data; } }, event: { findUnique: async () => ({ capacity: 10 }), updateMany: async () => { increments++; return { count: 1 }; } } };
  const payments = load('lib/payment-settlement.ts', { '@/lib/prisma': { prisma: { $transaction: async (fn: any) => fn(tx) } } });
  const payment = { id: 'pay', order_id: 'order', status: 'captured', captured: true, amount: 900, currency: 'INR' };
  const order = { id: 'order', status: 'paid', amount: 900, amount_paid: 900, amount_due: 0, currency: 'INR' };
  for (const bad of [{ status: 'authorized' }, { captured: false }, { order_id: 'other' }, { currency: 'USD' }, { amount: 1 }]) assert.throws(() => payments.validateCapturedPayment({ ...payment, ...bad }, order));
  assert.throws(() => payments.quotedTicketAmount({ grossAmount: 0, discountAmount: 0 }));
  await assert.rejects(() => payments.settleCapturedPayment(payment, order, 'other-ticket'));
  assert.equal(receipt, null);
  assert.equal((await payments.settleCapturedPayment(payment, order, 'ticket')).paidNowCount, 1);
  assert.equal(ticket.amountPaid, 900);
  assert.equal((await payments.settleCapturedPayment(payment, order)).paidNowCount, 0);
  assert.equal(increments, 1, 'replayed capture must not increment sold count');
  await assert.rejects(() => payments.settleCapturedPayment({ ...payment, id: 'other-payment' }, order));
  ticket.status = 'refunded';
  await assert.rejects(() => payments.settleCapturedPayment(payment, order));

  let created: any;
  const ticketsRoute = load('app/api/tickets/route.ts', { ...mocks, '@/lib/prisma': { prisma: { event: { findUnique: async () => ({ id: 'event', name: 'Event', price: 1000, capacity: 10, soldCount: 0, publicationStatus: 'published', isActive: true, registrationFields: [] }) }, siteConfig: { findUnique: async () => null }, ticket: { count: async () => 0, create: async ({ data }: any) => { created = data; return data; } }, $transaction: async (ops: any) => Promise.all(ops) } } });
  assert.equal((await ticketsRoute.POST(request({ name: 'Guest', eventId: 'event', isFree: true, amount: 0, status: 'paid' }))).status, 200);
  assert.equal(created.status, 'pending', 'caller cannot issue paid tickets using isFree, status or amount');
  assert.equal(created.token, undefined);

  let session: any = { user: { id: 'scanner', role: 'SCANNER', assignedEventIds: ['event'] } };
  let checkTicket: any = { id: 'ticket', eventId: 'event', status: 'paid', checkedIn: false, token: 'secret', Event: { name: 'Event' } };
  let cas: any;
  const checkTx = { ticket: { updateMany: async (args: any) => { cas = args.where; return { count: 0 }; } } };
  const checkRoute = load('app/api/checkin/route.ts', { ...mocks, '@/lib/auth': { getSession: async () => session, hasEventAccess: (_s: any, id: string) => session.user.assignedEventIds.includes(id) }, '@/lib/security-events': { isSecurityKeyBlocked: async () => false, logSecurityEvent: async () => {} }, '@/lib/prisma': { prisma: { ticket: { findUnique: async () => checkTicket }, $transaction: async (fn: any) => fn(checkTx), checkInLog: { findFirst: async () => null, create: async () => {} } } } });
  for (const [changes, body, status] of [
    [{ status: 'pending' }, { token: 'secret' }, 400], [{ eventId: 'other' }, { token: 'secret' }, 403], [{}, { token: 'wrong' }, 403], [{ checkedIn: true }, { token: 'secret' }, 409],
  ] as const) {
    const original = checkTicket; checkTicket = { ...original, ...changes };
    assert.equal((await checkRoute.POST(request({ ticketId: 'ticket', ...body }))).status, status);
    checkTicket = original;
  }
  assert.equal((await checkRoute.POST(request({ ticketId: 'ticket', token: 'secret' }))).status, 409);
  assert.equal(cas.token, 'secret', 'transfer during scan invalidates old token atomically');
  assert.equal(cas.eventId, 'event');
  assert.equal(cas.checkedIn, false);
  let transferUpdate: any;
  const transfer = load('app/api/tickets/transfer/route.ts', { ...mocks,
    '@/lib/ticket-access': { authorizeTicketAccess: async () => ({ allowed: true }) },
    '@/lib/prisma': { prisma: { ticket: { findUnique: async () => checkTicket, updateMany: async (args: any) => { transferUpdate = args; return { count: 1 }; } }, auditLog: { create: async () => {} } } },
  });
  assert.equal((await transfer.POST(request({ ticketId: 'ticket', token: 'secret', newOwnerName: 'New owner', newOwnerEmail: 'new@example.com' }))).status, 200);
  assert.equal(transferUpdate.data.userId, null, 'previous account loses access after transfer');
  assert.notEqual(transferUpdate.data.token, 'secret');
  assert.equal(transferUpdate.where.token, 'secret');
  assert.equal(transferUpdate.where.checkedIn, false);

  console.log('Security boundary regressions passed (role sync, API access, pricing, capture/replay, check-in).');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
