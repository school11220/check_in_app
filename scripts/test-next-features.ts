import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { NextRequest } from 'next/server';
import { load } from './test-module-loader';
import { approvedCertificateImage, approvedCertificateTemplate } from '../lib/certificate-assets';
import { assertSalesOpen } from '../lib/inventory';
import { refundAmountFor } from '../lib/refunds';

const post = (body: unknown, key?: string) => new NextRequest('https://eventhub.example/api/test', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(key ? { 'Idempotency-Key': key } : {}) }, body: JSON.stringify(body) });
async function main() {
  for (const unsafe of ['http://127.0.0.1/admin', 'http://169.254.169.254/latest/meta-data', 'https://example.com/image.png', '../../etc/passwd', 'file:///etc/passwd', 'data:image/svg+xml;base64,PHN2Zz4=']) assert.throws(() => approvedCertificateImage(unsafe));
  assert.throws(() => approvedCertificateTemplate({ elements: [{ type: 'image', x: 1, y: 1, content: 'http://localhost/private' }] }));
  assert.equal(approvedCertificateImage(''), undefined);
  const open = { publicationStatus: 'published', isActive: true, registrationDeadline: '2099-01-01' };
  assert.doesNotThrow(() => assertSalesOpen(open, {}));
  for (const event of [{ ...open, isActive: false }, { ...open, publicationStatus: 'draft' }, { ...open, registrationDeadline: '2020-01-01' }, { ...open, registrationDeadline: 'invalid' }]) assert.throws(() => assertSalesOpen(event, {}));
  assert.throws(() => assertSalesOpen(open, { globalSalesPaused: true }));
  const paid = { amountPaid: 900, status: 'paid', checkedIn: false, refundPending: false };
  assert.equal(refundAmountFor(paid, 'full', undefined), 900);
  assert.equal(refundAmountFor(paid, 'partial', 300), 300);
  for (const amount of [0, -1, 900.5, 901, NaN, '300']) assert.throws(() => refundAmountFor(paid, 'partial', amount));
  assert.throws(() => refundAmountFor({ ...paid, refundPending: true }, 'full', undefined));
  assert.throws(() => refundAmountFor({ ...paid, amountPaid: 0 }, 'full', undefined), 'free ticket cannot be refunded using the current event price');

  let settings: any = { siteName: 'Old', scannerDevices: [{ secret: 'private' }], eventSettings: { event: { checkIn: { manualEnabled: true } } }, teamMembers: [{ email: 'private@example.com' }], unexpectedSecret: 'private' };
  const auth = { getSession: async () => ({ user: { id: 'admin', role: 'ADMIN' } }), hasRole: () => true, ADMIN_ROLES: ['ADMIN'] };
  const settingsRoute = load('app/api/settings/route.ts', { '@/lib/auth': auth, '@/lib/logger': { logAudit: async () => {} }, '@/lib/prisma': { prisma: { siteConfig: { findUnique: async () => ({ settings }) }, $queryRaw: async (_sql: unknown, value: string) => { settings = { ...settings, ...JSON.parse(value) }; return [{ settings }]; } } } });
  const before = await settingsRoute.GET(); const publicSettings = (await before.json()).siteSettings;
  for (const privateKey of ['scannerDevices', 'eventSettings', 'teamMembers', 'unexpectedSecret']) assert.equal(publicSettings[privateKey], undefined);
  assert.equal((await settingsRoute.POST(post({ siteSettings: { siteName: 'New', scannerDevices: [] } }))).status, 200);
  assert.equal(settings.siteName, 'New'); assert.equal(settings.scannerDevices[0].secret, 'private');
  assert.equal(settings.eventSettings.event.checkIn.manualEnabled, true, 'branding save preserves operational sections');

  const event = { id: 'event', name: 'Event', price: 1000, capacity: 2, soldCount: 0, publicationStatus: 'published', isActive: true, registrationFields: [] };
  let created = 0, previous: any = null;
  const tx: any = { $queryRaw: async () => [], registrationRequest: { findUnique: async () => previous, create: async ({ data }: any) => { previous = data; return data; } }, event: { findUnique: async () => event, findUniqueOrThrow: async () => event }, siteConfig: { findUnique: async () => null }, ticket: { count: async () => 0, create: async ({ data }: any) => { created++; return data; } } };
  tx.$transaction = async (fn: any) => fn(tx);
  const registration = load('app/api/tickets/route.ts', { '@/lib/prisma': { prisma: tx }, '@clerk/nextjs/server': { auth: async () => ({ userId: null }) }, '@/lib/rate-limit': { enforceRateLimit: async () => null } });
  const body = { name: 'Guest', eventId: 'event' };
  assert.equal((await registration.POST(post(body, 'request-key-123'))).status, 200);
  assert.equal((await registration.POST(post(body, 'request-key-123'))).status, 200);
  assert.equal(created, 1, 'retry returns the original reservation rather than creating more tickets');
  assert.equal((await registration.POST(post({ ...body, name: 'Another' }, 'request-key-123'))).status, 409);

  let updated = 0, logs: any[] = [], accepted = false;
  const delivery = load('lib/ticket-delivery.ts', { '@/lib/ticket-email': { sendTicketEmail: async () => ({ success: accepted }) }, '@/lib/prisma': { prisma: { ticket: { findUnique: async () => ({ id: 't', email: 'current@example.com', name: 'Current owner', token: 'current-token', status: 'paid', amountPaid: 100, Event: { name: 'Event', date: new Date(), venue: 'Venue' } }), update: async () => { updated++; } }, ticketDeliveryLog: { create: async ({ data }: any) => logs.push(data) } } } });
  await assert.rejects(() => delivery.deliverTicket('t'));
  assert.equal(updated, 0); assert.equal(logs[0].success, false);
  accepted = true; await delivery.deliverTicket('t'); assert.equal(updated, 1); assert.equal(logs[1].success, true);
  let refundState: any = { id: 'refund-request', idempotencyKey: 'stable-refund-key', ticketId: 'ticket', eventId: 'event', paymentId: 'payment', amount: 300, status: 'requested', providerRefundId: null, reason: 'Test', requestedBy: 'admin' };
  let balance = 900, calls = 0; const bodies: string[] = [];
  const refundTx: any = { $queryRaw: async () => [], refundRequest: { findUniqueOrThrow: async () => ({ ...refundState }), update: async ({ data }: any) => { Object.assign(refundState, data); return { ...refundState }; } }, ticket: { findUniqueOrThrow: async () => ({ id: 'ticket', eventId: 'event', razorpayPaymentId: 'payment', amountPaid: balance, refundPending: true }), update: async ({ data }: any) => { if (data.amountPaid?.decrement) balance -= data.amountPaid.decrement; } }, auditLog: { create: async () => {} } };
  const refundDb = { ...refundTx, $transaction: async (fn: any) => fn(refundTx) };
  const transport = load('lib/refunds.ts', { '@/lib/prisma': { prisma: refundDb }, fetch: async (_url: string, options: any) => {
    calls++; assert.equal(options.headers['X-Refund-Idempotency'], 'stable-refund-key');
    if (options.method === 'POST') bodies.push(options.body);
    if (calls === 1) throw Error('Simulated network loss');
    return { ok: true, json: async () => ({ id: 'provider-refund', payment_id: 'payment', amount: 300, currency: 'INR', status: calls === 2 ? 'pending' : 'processed' }) };
  } });
  const beforeKeys = [process.env.RAZORPAY_KEY_ID, process.env.RAZORPAY_KEY_SECRET];
  process.env.RAZORPAY_KEY_ID = 'mock-provider-id'; process.env.RAZORPAY_KEY_SECRET = 'mock-provider-secret';
  try {
    await assert.rejects(() => transport.processRefund('refund-request'));
    await assert.rejects(() => transport.processRefund('refund-request'));
    assert.equal(balance, 900); assert.equal(refundState.status, 'pending'); assert.equal(bodies[0], bodies[1], 'ambiguous refund retries use the identical body');
    await transport.processRefund('refund-request');
    assert.equal(balance, 600); assert.equal(refundState.status, 'succeeded');
    await transport.processRefund('refund-request'); assert.equal(calls, 3, 'settled refund does not hit the gateway again');
  } finally { for (const [index, key] of ['RAZORPAY_KEY_ID', 'RAZORPAY_KEY_SECRET'].entries()) { if (beforeKeys[index] === undefined) delete process.env[key]; else process.env[key] = beforeKeys[index]; } }
  let receiptEmail: any;
  const receipt = load('lib/ticket-delivery.ts', { '@/lib/email': { sendTransactionalEmail: async (message: any) => { receiptEmail = message; return { success: true }; } }, '@/lib/prisma': { prisma: { ticket: { findMany: async () => [{ id: 'owned', name: '<b>Guest</b>', token: 'original', Event: { name: 'Event' } }, { id: 'transferred', name: 'New owner', token: 'rotated', Event: { name: 'Event' } }] } } } });
  await receipt.deliverPurchaseReceipt({ orderId: 'order', buyerEmail: 'buyer@example.com', tickets: [{ id: 'owned', tokenHash: createHash('sha256').update('original').digest('hex') }, { id: 'transferred', tokenHash: createHash('sha256').update('old-token').digest('hex') }] });
  assert.equal(receiptEmail.to, 'buyer@example.com'); assert.match(receiptEmail.htmlContent, /owned/); assert.doesNotMatch(receiptEmail.htmlContent, /transferred|rotated|<b>Guest/);

  const oldSMS = process.env.FAST2SMS_API_KEY;
  process.env.FAST2SMS_API_KEY = '';
  try { const sms = load('lib/sms.ts', {}); assert.equal((await sms.sendSMS({ to: '919999999999', message: 'test' })).success, false, 'missing provider cannot report a mock delivery success'); }
  finally { if (oldSMS === undefined) delete process.env.FAST2SMS_API_KEY; else process.env.FAST2SMS_API_KEY = oldSMS; }
  console.log('Next feature regressions passed: certificate isolation, sales windows, refund bounds, settings privacy, idempotent registration and delivery retries.');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
