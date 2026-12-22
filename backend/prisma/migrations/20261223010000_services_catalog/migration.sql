-- CreateTable
CREATE TABLE "Service" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "durationMinutes" INTEGER NOT NULL,
    "priceCentavos" INTEGER NOT NULL,
    "role" "ClinicalRole" NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Service_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PromoCode" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "detail" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PromoCode_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Service_active_sortOrder_idx" ON "Service"("active", "sortOrder");

-- CreateIndex
CREATE UNIQUE INDEX "PromoCode_code_key" ON "PromoCode"("code");

-- CreateIndex
CREATE INDEX "PromoCode_active_sortOrder_idx" ON "PromoCode"("active", "sortOrder");

-- Seed the catalog (lib/data.ts services sv1–sv7; priceCentavos = pesos × 100)
-- and promo codes so booking create / triage escalation work immediately
-- after migrate deploy, before any seed run. Idempotent.
INSERT INTO "Service" ("id", "name", "durationMinutes", "priceCentavos", "role", "active", "sortOrder", "createdAt", "updatedAt") VALUES
    ('sv1', 'Vet Consultation', 30, 85000, 'VET', true, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
    ('sv2', 'Vaccination', 20, 70000, 'VET_ASSISTANT', true, 2, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
    ('sv3', 'Health Checkup', 30, 65000, 'VET', true, 3, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
    ('sv4', 'Full Grooming', 120, 145000, 'GROOMER', true, 4, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
    ('sv5', 'Bath & Brush', 60, 75000, 'GROOMER', true, 5, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
    ('sv6', 'Nail Trim & Ears', 20, 35000, 'GROOMER', true, 6, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
    ('sv7', 'Microchipping', 15, 120000, 'VET_ASSISTANT', true, 7, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
ON CONFLICT ("id") DO NOTHING;

INSERT INTO "PromoCode" ("id", "code", "label", "detail", "active", "sortOrder", "createdAt", "updatedAt") VALUES
    ('promo-pawelcome10', 'PAWELCOME10', '10% off your first visit', 'New clients only. One use per pet.', true, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
    ('promo-groom15', 'GROOM15', '15% off Full Grooming', 'Any breed, every Tuesday.', true, 2, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
    ('promo-vetfree', 'VETFREE', 'Free vet consult', 'With any paid vaccination.', true, 3, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
ON CONFLICT ("code") DO NOTHING;
