-- AlterTable
ALTER TABLE "ClinicNotification" ADD COLUMN     "actorId" TEXT,
ADD COLUMN     "dedupeKey" TEXT,
ADD COLUMN     "event" TEXT,
ADD COLUMN     "recipientRole" "AccessRole",
ADD COLUMN     "recipientUserId" TEXT,
ADD COLUMN     "sourceRef" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "ClinicNotification_dedupeKey_key" ON "ClinicNotification"("dedupeKey");

-- CreateIndex
CREATE INDEX "ClinicNotification_recipientUserId_idx" ON "ClinicNotification"("recipientUserId");

-- CreateIndex
CREATE INDEX "ClinicNotification_sourceRef_idx" ON "ClinicNotification"("sourceRef");

