import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

async function main() {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) { console.log('TEST_DATABASE_URL is not configured; PostgreSQL settlement tests skipped.'); return; }
  if (!['localhost', '127.0.0.1', '::1'].includes(new URL(url).hostname)) throw Error('Settlement tests require a disposable local PostgreSQL database');
  process.env.POSTGRES_PRISMA_URL = url;
  process.env.TICKET_SECRET_KEY ||= 'local-integration-test-only';
  const { prisma } = await import('../lib/prisma');
  const { settleCapturedPayment } = await import('../lib/payment-settlement');
  const suffix = randomUUID();
  const eventId = `settlement-test-${suffix}`;
  const orderId = `order-${suffix}`, paymentId = `payment-${suffix}`;
  const payment = { id: paymentId, order_id: orderId, status: 'captured', captured: true, amount: 1800, currency: 'INR' };
  const order = { id: orderId, status: 'paid', amount: 1800, amount_paid: 1800, amount_due: 0, currency: 'INR' };
  try {
    await prisma.event.create({ data: { id: eventId, name: 'Settlement integration test', date: new Date(), capacity: 2 } });
    await prisma.ticket.createMany({ data: [1, 2].map(n => ({ id: `${eventId}-${n}`, name: `Guest ${n}`, eventId, razorpayOrderId: orderId, grossAmount: 1000, discountAmount: 100 })) });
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
    console.log('PostgreSQL concurrent settlement, replay, unique receipt, and rollback tests passed.');
  } finally {
    await prisma.event.deleteMany({ where: { id: eventId } });
    await prisma.paymentSettlement.deleteMany({ where: { paymentId: { in: [paymentId, `overflow-${paymentId}`] } } });
    await prisma.$disconnect();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
