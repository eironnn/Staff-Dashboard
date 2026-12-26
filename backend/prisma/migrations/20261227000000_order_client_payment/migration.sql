-- Order creation + payment recording (Slice A): link the buyer client
-- (nullable — historical/app orders have none), snapshot the display
-- name, and stamp when payment was recorded. Additive only; existing
-- rows keep NULLs and their current status/method.
ALTER TABLE "Order" ADD COLUMN "clientId" TEXT;
ALTER TABLE "Order" ADD COLUMN "clientName" TEXT;
ALTER TABLE "Order" ADD COLUMN "paidAt" TIMESTAMP(3);

CREATE INDEX "Order_clientId_idx" ON "Order"("clientId");

ALTER TABLE "Order" ADD CONSTRAINT "Order_clientId_fkey"
  FOREIGN KEY ("clientId") REFERENCES "Client"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;
