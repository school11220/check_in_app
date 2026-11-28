CREATE TABLE "PaymentSettlement" (
    "paymentId" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "amount" INTEGER NOT NULL CHECK ("amount" > 0),
    "currency" TEXT NOT NULL CHECK ("currency" = 'INR'),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PaymentSettlement_pkey" PRIMARY KEY ("paymentId")
);
CREATE UNIQUE INDEX "PaymentSettlement_orderId_key" ON "PaymentSettlement"("orderId");
