-- Missing-creation-features Slice B: additive columns only.
-- Appointment.notes (staff create form), Appointment.noShowAt (no-show
-- marking; client counter moves in the same transaction),
-- WaitingEntry.visitCountedAt / Invoice.spendCountedAt (exactly-once
-- client-counter maintenance; pre-existing rows stay NULL so seed
-- history is never double-counted), Thread.clientId (staff-started
-- threads link the client), Reminder.dedupeKey (generation dedupe).
ALTER TABLE "Appointment" ADD COLUMN "notes" TEXT;
ALTER TABLE "Appointment" ADD COLUMN "noShowAt" TIMESTAMP(3);
ALTER TABLE "WaitingEntry" ADD COLUMN "visitCountedAt" TIMESTAMP(3);
ALTER TABLE "Invoice" ADD COLUMN "spendCountedAt" TIMESTAMP(3);
ALTER TABLE "Thread" ADD COLUMN "clientId" TEXT;
ALTER TABLE "Reminder" ADD COLUMN "dedupeKey" TEXT;

CREATE UNIQUE INDEX "Reminder_dedupeKey_key" ON "Reminder"("dedupeKey");
CREATE INDEX "Thread_clientId_idx" ON "Thread"("clientId");

ALTER TABLE "Thread" ADD CONSTRAINT "Thread_clientId_fkey"
  FOREIGN KEY ("clientId") REFERENCES "Client"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;
