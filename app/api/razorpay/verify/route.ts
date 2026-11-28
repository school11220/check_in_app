import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import { enforceRateLimit } from '@/lib/rate-limit';
import Razorpay from 'razorpay';
import { allocatePaidAmount } from '@/lib/pricing';
import { settleCapturedPayment, validateCapturedPayment } from '@/lib/payment-settlement';
import { generateTicketToken, timingSafeStringEqual } from '@/lib/ticket-security';
import { logSecurityEvent } from '@/lib/security-events';
import { enqueuePaymentRecovery } from '@/lib/payment-recovery';

// Verify Razorpay payment
export async function POST(request: NextRequest) {
    let gatewayConfirmed = false;
    let recoveryContext: { orderId?: string; paymentId?: string; ticketId?: string; eventId?: string } = {};
    let recoverySignature = '';
    try {
        const rateLimited = await enforceRateLimit(request, 'razorpay-verify', { requests: 10, window: '1 m' });
        if (rateLimited) return rateLimited;

        const body = await request.json();
        const { razorpay_order_id, razorpay_payment_id, razorpay_signature, ticketId, emailStyles } = body;
        recoveryContext = { orderId: razorpay_order_id, paymentId: razorpay_payment_id, ticketId };
        recoverySignature = razorpay_signature;

        if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature || !ticketId) {
            return NextResponse.json({ error: 'Missing payment verification details' }, { status: 400 });
        }

        // Verify signature
        const secret = process.env.RAZORPAY_KEY_SECRET;
        if (!secret) {
            console.error('RAZORPAY_KEY_SECRET not configured');
            return NextResponse.json({ error: 'Payment verification not configured' }, { status: 500 });
        }
        const text = razorpay_order_id + '|' + razorpay_payment_id;
        const expectedSignature = crypto
            .createHmac('sha256', secret)
            .update(text)
            .digest('hex');

        if (!timingSafeStringEqual(expectedSignature, razorpay_signature)) {
            console.error('Invalid payment signature');
            await logSecurityEvent(request, {
                type: 'payment_failed',
                key: `razorpay:${razorpay_order_id || 'missing-order'}`,
                ticketId: ticketId || null,
                details: { reason: 'invalid_signature', razorpay_order_id, razorpay_payment_id },
            });
            return NextResponse.json({ error: 'Invalid payment signature' }, { status: 400 });
        }

        const razorpayKeyId = process.env.RAZORPAY_KEY_ID;
        if (!razorpayKeyId || !secret) {
            return NextResponse.json({ error: 'Payment verification not configured' }, { status: 500 });
        }

        const razorpay = new Razorpay({
            key_id: razorpayKeyId,
            key_secret: secret,
        });

        const payment = await razorpay.payments.fetch(razorpay_payment_id);
        const order = await razorpay.orders.fetch(razorpay_order_id);
        const paidTotal = validateCapturedPayment(payment, order);
        gatewayConfirmed = true;
        const paymentResult = await settleCapturedPayment(payment, order, ticketId);
        const { updatedTickets, paidNowCount } = paymentResult;
        const ticketData = updatedTickets.find((ticket) => ticket.id === ticketId) || updatedTickets[0];
        const amountPaid = ticketData.amountPaid || allocatePaidAmount(paidTotal, updatedTickets.length, 0);
        const primaryToken = ticketData.token || generateTicketToken(ticketId);
        const baseUrl = process.env.NEXT_PUBLIC_BASE_URL || 'http://localhost:3000';
        const ticketUrl = `${baseUrl}/ticket/${ticketId}?success=true&token=${encodeURIComponent(primaryToken)}`;

        const recipientEmail = ticketData?.email;
        if (paidNowCount > 0 && recipientEmail && ticketData?.Event) {
            try {
                const { sendTicketEmail } = await import('@/lib/ticket-email');

                const emailResult = await sendTicketEmail({
                    to: recipientEmail,
                    ticketId,
                    token: primaryToken,
                    eventName: ticketData.Event.name,
                    attendeeName: ticketData.name || 'Guest',
                    eventDate: ticketData.Event.date?.toISOString?.() || 'TBA',
                    venue: ticketData.Event.venue || 'TBA',
                    amountPaid,
                    transactionId: razorpay_payment_id,
                    orderId: razorpay_order_id,
                    paymentDate: new Date().toISOString(),
                    paymentMode: 'Online Payment',
                    emailStyles,
                });

                if (!emailResult.success) {
                    const emailError = 'error' in emailResult ? emailResult.error : 'message' in emailResult ? emailResult.message : 'Unknown email error';
                    console.warn('Ticket email was not sent:', emailError);
                }
            } catch (emailError) {
                console.warn('Email sending failed:', emailError);
            }
        } else {
            console.warn('Skipping confirmation email because no new paid ticket or recipient email was available');
        }

        return NextResponse.json({
            success: true,
            ticketId: ticketId,
            token: primaryToken,
            ticketUrl,
            alreadyVerified: paidNowCount === 0,
            message: 'Payment verified successfully',
        });
    } catch (error: any) {
        console.error('Payment verification failed:', error);
        if (gatewayConfirmed && request.headers.get('x-recovery-worker') !== '1') {
            await enqueuePaymentRecovery({
                operation: 'payment_verification', ...recoveryContext,
                payload: { orderId: recoveryContext.orderId || null, paymentId: recoveryContext.paymentId || null, ticketId: recoveryContext.ticketId || null, signature: recoverySignature },
                error,
            });
        }
        if (error?.status) {
            return NextResponse.json({ error: error.message }, { status: error.status });
        }
        return NextResponse.json(
            { error: 'Payment verification failed' },
            { status: 500 }
        );
    }
}
