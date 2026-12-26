-- Missing-creation-features Slice C: additive only.
-- Services/suppliers catalog CRUD (Supplier.active; Service already had
-- active/sortOrder), promo redemption (discount fields + race-safe
-- remainingUses counter + PromoRedemption records; Appointment/Order
-- promo snapshot + discount + stored applied total), announcement
-- channel + awaiting-pickup audience, per-user appearance sync.
-- Existing rows keep working: defaults preserve current behavior
-- (suppliers active, announcements IN_APP, appearance SYSTEM, promo
-- codes unlimited with no expiry until the seed values below land).

-- Per-user appearance (theme sync).
CREATE TYPE "Appearance" AS ENUM ('SYSTEM', 'LIGHT', 'DARK');
ALTER TABLE "User" ADD COLUMN "appearance" "Appearance" NOT NULL DEFAULT 'SYSTEM';

-- Supplier deactivation.
ALTER TABLE "Supplier" ADD COLUMN "active" BOOLEAN NOT NULL DEFAULT true;

-- Promo discount model.
CREATE TYPE "PromoDiscountType" AS ENUM ('PERCENT', 'FIXED');
ALTER TABLE "PromoCode" ADD COLUMN "discountType" "PromoDiscountType" NOT NULL DEFAULT 'PERCENT';
ALTER TABLE "PromoCode" ADD COLUMN "discountValue" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "PromoCode" ADD COLUMN "serviceId" TEXT;
ALTER TABLE "PromoCode" ADD COLUMN "oncePerPet" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "PromoCode" ADD COLUMN "usageLimit" INTEGER;
ALTER TABLE "PromoCode" ADD COLUMN "remainingUses" INTEGER;
ALTER TABLE "PromoCode" ADD COLUMN "expiresAt" TIMESTAMP(3);

-- Seed promo semantics (labels/details already promise these):
-- PAWELCOME10 = 10% off, one use per pet; GROOM15 = 15% off Full
-- Grooming (sv4); VETFREE = free Vet Consultation (sv1). No usage
-- limit / expiry: remainingUses stays NULL (unlimited).
UPDATE "PromoCode" SET "discountType" = 'PERCENT', "discountValue" = 10, "oncePerPet" = true
  WHERE "code" = 'PAWELCOME10';
UPDATE "PromoCode" SET "discountType" = 'PERCENT', "discountValue" = 15, "serviceId" = 'sv4'
  WHERE "code" = 'GROOM15';
UPDATE "PromoCode" SET "discountType" = 'PERCENT', "discountValue" = 100, "serviceId" = 'sv1'
  WHERE "code" = 'VETFREE';

-- Redemption records.
CREATE TABLE "PromoRedemption" (
    "id" TEXT NOT NULL,
    "promoCodeId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "appointmentId" TEXT,
    "orderId" TEXT,
    "clientId" TEXT,
    "petId" TEXT,
    "oncePerPet" BOOLEAN NOT NULL DEFAULT false,
    "discountCentavos" INTEGER NOT NULL,
    "totalBeforeCentavos" INTEGER NOT NULL,
    "totalAfterCentavos" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PromoRedemption_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "PromoRedemption_appointmentId_key" ON "PromoRedemption"("appointmentId");
CREATE UNIQUE INDEX "PromoRedemption_orderId_key" ON "PromoRedemption"("orderId");
CREATE INDEX "PromoRedemption_promoCodeId_idx" ON "PromoRedemption"("promoCodeId");
CREATE INDEX "PromoRedemption_petId_idx" ON "PromoRedemption"("petId");
CREATE INDEX "PromoRedemption_clientId_idx" ON "PromoRedemption"("clientId");
-- Once-per-pet enforcement: a pet can redeem a oncePerPet code at most
-- once, enforced by the database even under concurrent requests.
-- (Partial index: not expressible in schema.prisma.)
CREATE UNIQUE INDEX "PromoRedemption_once_per_pet_key"
  ON "PromoRedemption"("promoCodeId", "petId")
  WHERE "oncePerPet" = true AND "petId" IS NOT NULL;

ALTER TABLE "PromoRedemption" ADD CONSTRAINT "PromoRedemption_promoCodeId_fkey"
  FOREIGN KEY ("promoCodeId") REFERENCES "PromoCode"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

-- Promo snapshot on the discounted records.
ALTER TABLE "Appointment" ADD COLUMN "promoCode" TEXT;
ALTER TABLE "Appointment" ADD COLUMN "discountCentavos" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Order" ADD COLUMN "promoCode" TEXT;
ALTER TABLE "Order" ADD COLUMN "discountCentavos" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Order" ADD COLUMN "totalCentavos" INTEGER;

-- Announcement channel + awaiting-pickup audience.
CREATE TYPE "AnnouncementChannel" AS ENUM ('IN_APP', 'SMS', 'EMAIL', 'PUSH');
ALTER TABLE "Announcement" ADD COLUMN "channel" "AnnouncementChannel" NOT NULL DEFAULT 'IN_APP';
ALTER TYPE "AnnouncementAudience" ADD VALUE 'AWAITING_PICKUP';
