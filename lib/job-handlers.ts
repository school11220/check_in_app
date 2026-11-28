import { reconcileCheckout } from '@/lib/checkout-intents';
import { processRefund } from '@/lib/refunds';
import { deliverPurchaseReceipt, deliverTicket } from '@/lib/ticket-delivery';
import Razorpay from 'razorpay';
import { settleCapturedPayment } from '@/lib/payment-settlement';
import type { BackgroundJob } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { normalizeRazorpayWebhook } from '@/lib/payment-reconciliation';

type JobPayload = Record<string, unknown>;

async function reconcileRazorpayWebhook(job: BackgroundJob) {
  const payload = job.payload as JobPayload;
  const webhookEventId = String(payload.webhookEventId || '');
  if (!webhookEventId) throw new Error('Webhook event ID is missing');
  const webhook = await prisma.webhookEvent.findUnique({ where: { id: webhookEventId } });
  if (!webhook || webhook.status === 'processed') return;
  const normalized = normalizeRazorpayWebhook(webhook.payload);
  if (normalized.type.startsWith('refund.')) {
    const entity = (webhook.payload as any)?.payload?.refund?.entity;
    if (!entity?.id || !entity.payment_id) throw new Error('Refund event has no provider identity');
    const refund = await prisma.refundRequest.findFirst({ where: { OR: [{ providerRefundId: entity.id }, ...(typeof entity.notes?.refundRequestId === 'string' ? [{ id: entity.notes.refundRequestId }] : [])] } });
    if (refund) {
      if (refund.paymentId !== entity.payment_id || refund.amount !== entity.amount) throw new Error('Refund webhook binding mismatch');
      await prisma.refundRequest.updateMany({ where: { id: refund.id, providerRefundId: null }, data: { providerRefundId: entity.id } });
      await processRefund(refund.id);
    }
    await prisma.webhookEvent.update({ where: { id: webhook.id }, data: { status: 'processed', processedAt: new Date() } });
    return;
  }
  if (!normalized.orderId) throw new Error('Razorpay order ID is missing');

  if (normalized.type === 'payment.failed') {
    await prisma.$transaction([
      prisma.webhookEvent.update({ where: { id: webhook.id }, data: { status: 'processed', processedAt: new Date(), attempts: { increment: 1 } } }),
      prisma.paymentReconciliationAttempt.create({ data: { webhookEventId: webhook.id, orderId: normalized.orderId, paymentId: normalized.paymentId, outcome: 'provider_failed' } }),
    ]);
    return;
  }

  if (!process.env.RAZORPAY_KEY_ID || !process.env.RAZORPAY_KEY_SECRET) throw new Error('Payment reconciliation requires gateway credentials');
  const gateway = new Razorpay({ key_id: process.env.RAZORPAY_KEY_ID, key_secret: process.env.RAZORPAY_KEY_SECRET });
  const paymentId = normalized.paymentId || (await gateway.orders.fetchPayments(normalized.orderId)).items.find(payment => payment.status === 'captured')?.id;
  if (!paymentId) throw new Error('Captured payment has not arrived yet');
  const payment = await gateway.payments.fetch(paymentId);
  const order = await gateway.orders.fetch(normalized.orderId);
  const result = await settleCapturedPayment(payment, order);
  await prisma.$transaction([
    prisma.webhookEvent.update({ where: { id: webhook.id }, data: { status: 'processed', processedAt: new Date(), attempts: { increment: 1 }, lastError: null } }),
    prisma.paymentReconciliationAttempt.create({ data: { webhookEventId: webhook.id, orderId: normalized.orderId, paymentId, outcome: result.paidNowCount ? 'settled' : 'already_settled' } }),
  ]);
}

export async function handleBackgroundJob(job: BackgroundJob) {
  switch (job.type) {
    case 'checkout.reconcile':
      return reconcileCheckout(String((job.payload as JobPayload).intentId || ''));
    case 'refund.process':
      return processRefund(String((job.payload as JobPayload).refundRequestId || ''));
    case 'purchase.receipt':
      return deliverPurchaseReceipt(job.payload as any);
    case 'ticket.deliver':
      return deliverTicket(String((job.payload as JobPayload).ticketId || ''), (job.payload as JobPayload).channel === 'sms' ? 'sms' : 'email');
    case 'razorpay.webhook.reconcile':
      return reconcileRazorpayWebhook(job);
    case 'payment.recovery': {
      const payload = job.payload as JobPayload;
      const baseUrl = process.env.NEXT_PUBLIC_BASE_URL;
      if (!baseUrl || !payload.orderId || !payload.paymentId || !payload.ticketId || !payload.signature) throw new Error('Payment recovery payload is incomplete or base URL is not configured');
      const response = await fetch(new URL('/api/razorpay/verify', baseUrl), { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-recovery-worker': '1' }, body: JSON.stringify({ razorpay_order_id: payload.orderId, razorpay_payment_id: payload.paymentId, razorpay_signature: payload.signature, ticketId: payload.ticketId }) });
      if (!response.ok) throw new Error(`Payment recovery verification failed with ${response.status}`);
      return;
    }
    default:
      throw new Error(`Unsupported background job type: ${job.type}`);
  }
}
