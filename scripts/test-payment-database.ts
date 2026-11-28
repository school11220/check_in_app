import assert from 'node:assert/strict';
import { load } from './test-module-loader';
import { NextRequest } from 'next/server';
import { randomUUID } from 'node:crypto';

async function main() {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) { console.log('TEST_DATABASE_URL is not configured; PostgreSQL settlement tests skipped.'); return; }
  if (!['localhost', '127.0.0.1', '::1'].includes(new URL(url).hostname)) throw Error('Settlement tests require a disposable local PostgreSQL database');
  process.env.POSTGRES_PRISMA_URL = url;
  process.env.TICKET_SECRET_KEY ||= 'local-integration-test-only';
  const { prisma } = await import('../lib/prisma');
  const { requestRefund, applyProviderRefund } = await import('../lib/refunds');
  const { availableInventory } = await import('../lib/inventory');
  const { patchSiteSettings } = await import('../lib/site-settings');
  const { createCheckoutOrder } = await import('../lib/checkout-intents');
  const { settleCapturedPayment } = await import('../lib/payment-settlement');
  const suffix = randomUUID();
  const eventId = `settlement-test-${suffix}`;
  const orderId = `order-${suffix}`, paymentId = `payment-${suffix}`;
  const payment = { id: paymentId, order_id: orderId, status: 'captured', captured: true, amount: 1800, currency: 'INR' };
  const order = { id: orderId, receipt: `${eventId}-1`, status: 'paid', amount: 1800, amount_paid: 1800, amount_due: 0, currency: 'INR' };
  try {
    await prisma.event.create({ data: { id: eventId, name: 'Settlement integration test', date: new Date(), capacity: 2 } });
    await prisma.ticket.createMany({ data: [1, 2].map(n => ({ id: `${eventId}-${n}`, name: `Guest ${n}`, email: 'test@example.invalid', eventId, razorpayOrderId: orderId, grossAmount: 1000, discountAmount: 100 })) });
    const results = await Promise.all(Array.from({ length: 4 }, () => settleCapturedPayment(payment, order)));
    assert.equal(results.reduce((sum, result) => sum + result.paidNowCount, 0), 2);
    assert.equal((await prisma.event.findUniqueOrThrow({ where: { id: eventId } })).soldCount, 2);
    assert.equal(await prisma.paymentSettlement.count({ where: { paymentId } }), 1);
    assert.equal(await prisma.ticket.count({ where: { eventId, status: 'paid', amountPaid: 900 } }), 2);
    await assert.rejects(() => settleCapturedPayment({ ...payment, id: `another-${paymentId}` }, order));
    // No capacity remains: ticket changes and receipt must both roll back.
    const overflowOrder = `overflow-${orderId}`, overflowPayment = `overflow-${paymentId}`;
    await prisma.ticket.create({ data: { id: `${eventId}-overflow`, name: 'Overflow', eventId, razorpayOrderId: overflowOrder, grossAmount: 1800 } });
    await assert.rejects(() => settleCapturedPayment({ ...payment, id: overflowPayment, order_id: overflowOrder }, { ...order, id: overflowOrder }));
    assert.equal(await prisma.paymentSettlement.count({ where: { paymentId: overflowPayment } }), 0);
    assert.equal((await prisma.ticket.findUniqueOrThrow({ where: { id: `${eventId}-overflow` } })).status, 'pending');
    assert.equal(await prisma.backgroundJob.count({ where: { eventId, type: 'ticket.deliver' } }), 2, 'every ticket queues one email across concurrent callback replays');
    assert.equal(await prisma.backgroundJob.count({ where: { eventId, type: 'purchase.receipt' } }), 1, 'one order confirmation contains the purchase ticket links');
    const refundKey = `refund-key-${suffix}`;
    const refunds = await Promise.all(Array.from({ length: 3 }, () => requestRefund(`${eventId}-1`, 'test-admin', 'partial', 300, 'Test', refundKey)));
    assert.equal(new Set(refunds.map(refund => refund.id)).size, 1);
    assert.equal(await prisma.ticket.updateMany({ where: { id: `${eventId}-1`, refundPending: false, checkedIn: false }, data: { checkedIn: true } }).then(result => result.count), 0, 'pending refund blocks concurrent admission');
    const provider = { id: `refund-${suffix}`, payment_id: paymentId, amount: 300, currency: 'INR', status: 'pending' };
    await applyProviderRefund(refunds[0].id, provider);
    assert.equal((await prisma.ticket.findUniqueOrThrow({ where: { id: `${eventId}-1` } })).amountPaid, 900, 'provider pending does not change accounting');
    await Promise.all(Array.from({ length: 3 }, () => applyProviderRefund(refunds[0].id, { ...provider, status: 'processed' })));
    const partial = await prisma.ticket.findUniqueOrThrow({ where: { id: `${eventId}-1` } });
    assert.equal(partial.amountPaid, 600); assert.equal(partial.refundedAmount, 300);
    const full = await requestRefund(partial.id, 'test-admin', 'full', undefined, 'Test full');
    await applyProviderRefund(full.id, { ...provider, id: `full-${suffix}`, amount: 600, status: 'processed' });
    assert.equal((await prisma.event.findUniqueOrThrow({ where: { id: eventId } })).soldCount, 1, 'full refund releases one seat');
    const heldId = `${eventId}-held`;
    await prisma.ticket.create({ data: { id: heldId, eventId, name: 'Held', holdExpiresAt: new Date(Date.now() + 60000) } });
    assert.equal(await prisma.$transaction(tx => availableInventory(tx, eventId, 2)), 0);
    await prisma.ticket.update({ where: { id: heldId }, data: { holdExpiresAt: new Date(Date.now() - 1) } });
    assert.equal(await prisma.$transaction(tx => availableInventory(tx, eventId, 2)), 1, 'expired holds release capacity without an in-memory timer');

    const registrationEvent = `${eventId}-registration`;
    await prisma.event.create({ data: { id: registrationEvent, name: 'Reservation integration', date: new Date(), capacity: 1, price: 0 } });
    const registrationRoute = load('app/api/tickets/route.ts', { '@/lib/prisma': { prisma }, '@clerk/nextjs/server': { auth: async () => ({ userId: null }) }, '@/lib/rate-limit': { enforceRateLimit: async () => null } });
    const request = (key: string) => new NextRequest('https://eventhub.example/api/tickets', { method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key }, body: JSON.stringify({ name: 'Reservation guest', eventId: registrationEvent }) });
    const keys = [`registration-a-${suffix}`, `registration-b-${suffix}`];
    const responses = await Promise.all(keys.map(key => registrationRoute.POST(request(key))));
    assert.deepEqual(responses.map(response => response.status).sort(), [200, 409], 'two concurrent guests cannot reserve the last seat');
    const winner = responses.findIndex(response => response.status === 200);
    assert.equal((await registrationRoute.POST(request(keys[winner]))).status, 200, 'registration retry reuses its committed booking even while capacity is held');
    const reservation = await responses[winner].json();
    const freeRoute = load('app/api/razorpay/order/route.ts', { '@/lib/prisma': { prisma }, '@/lib/job-dispatch': { dispatchJobs: () => {} }, '@/lib/rate-limit': { enforceRateLimit: async () => null } });
    const freeRequest = () => new NextRequest('https://eventhub.example/api/razorpay/order', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ticketId: reservation.ticketId }) });
    const freeResults = await Promise.all([freeRoute.POST(freeRequest()), freeRoute.POST(freeRequest())]);
    assert.equal(freeResults.filter(response => response.status === 200).length, 1, 'overlapping free checkouts settle once');
    assert.equal((await prisma.event.findUniqueOrThrow({ where: { id: registrationEvent } })).soldCount, 1);

    const intentEvent = `${eventId}-intent`;
    const intentTicket = `${intentEvent}-ticket`;
    await prisma.event.create({ data: { id: intentEvent, name: 'Intent integration', date: new Date(), capacity: 1, price: 900 } });
    await prisma.ticket.create({ data: { id: intentTicket, eventId: intentEvent, name: 'Intent guest' } });
    let creates = 0, remoteOrder: any;
    const gateway: any = { orders: { create: async (args: any) => { creates++; remoteOrder = { id: `intent-order-${suffix}`, ...args }; throw Error('Simulated timeout after provider created order'); }, all: async () => ({ items: remoteOrder ? [remoteOrder] : [] }), fetch: async () => remoteOrder } };
    await assert.rejects(() => createCheckoutOrder([intentTicket], intentEvent, 900, 0, null, gateway));
    const recovered = await createCheckoutOrder([intentTicket], intentEvent, 900, 0, null, gateway);
    assert.equal(recovered?.id, remoteOrder.id); assert.equal(creates, 1, 'ambiguous provider timeout is reconciled by persisted receipt rather than another order creation');
    assert.equal((await prisma.ticket.findUniqueOrThrow({ where: { id: intentTicket } })).razorpayOrderId, remoteOrder.id);
    await Promise.all([patchSiteSettings({ siteName: 'Concurrent settings test' }), patchSiteSettings({ checkInPolicy: { manualCheckInEnabled: true } })]);
    const settings = (await prisma.siteConfig.findUniqueOrThrow({ where: { id: 'default' } })).settings as any;
    assert.equal(settings.siteName, 'Concurrent settings test'); assert.equal(settings.checkInPolicy.manualCheckInEnabled, true);
    const festivalRoute = load('app/api/admin/festivals/route.ts', { '@/lib/prisma': { prisma }, '@/lib/auth': { getSession: async () => ({ user: { id: 'test-admin', role: 'ADMIN' } }) } });
    const festivalRequests = [1, 2].map(n => new NextRequest('https://eventhub.example/api/admin/festivals', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'add', festival: { id: `festival-${suffix}-${n}`, name: `Festival ${n}`, description: '', eventIds: [], startDate: '2099-01-01', endDate: '2099-01-02', isActive: true } }) }));
    const festivalResults = await Promise.all(festivalRequests.map(request => festivalRoute.POST(request)));
    assert.ok(festivalResults.every(response => response.status === 200));
    const merged = (await prisma.siteConfig.findUniqueOrThrow({ where: { id: 'default' } })).settings as any;
    assert.equal(merged.festivals.filter((festival: any) => festival.id.startsWith(`festival-${suffix}`)).length, 2, 'concurrent festival additions are both durable');
    console.log('PostgreSQL settlement, fulfilment, refund concurrency, expiring holds, last-seat reservations, free checkout, intent recovery and settings merge tests passed.');
  } finally {
    await prisma.event.deleteMany({ where: { id: { startsWith: eventId } } });
    await prisma.refundRequest.deleteMany({ where: { eventId } });
    await prisma.checkoutIntent.deleteMany({ where: { eventId: { startsWith: eventId } } });
    await prisma.registrationRequest.deleteMany({ where: { key: { endsWith: suffix } } });
    await prisma.paymentSettlement.deleteMany({ where: { paymentId: { in: [paymentId, `overflow-${paymentId}`] } } });
    await prisma.$disconnect();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
