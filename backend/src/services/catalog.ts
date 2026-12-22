import { BadRequestException } from '@nestjs/common';
import type { ClinicalRole, Service, ServiceKind } from '@prisma/client';

/**
 * Shared services-catalog derivations. The catalog row is the authority
 * for a booking's snapshot columns (name/kind/duration/price): booking
 * create and triage escalation derive them here instead of trusting
 * client-supplied fields or hard-coded constants.
 */

/** Groomer services are the GROOMING line; everything else is CLINICAL. */
export function serviceKindForRole(role: ClinicalRole): ServiceKind {
  return role === 'GROOMER' ? 'GROOMING' : 'CLINICAL';
}

/**
 * Catalog price as whole pesos for Appointment.price / Invoice.amount.
 * A price that is not a whole number of pesos is rejected, never
 * rounded: silently rounding would corrupt the invoice total. (The
 * seeded catalog is all whole pesos; this guards future catalog edits
 * made directly in the database.)
 */
export function wholePesosPrice(service: Pick<Service, 'name' | 'priceCentavos'>): number {
  if (service.priceCentavos < 0 || service.priceCentavos % 100 !== 0) {
    throw new BadRequestException(
      `${service.name} is priced at ${service.priceCentavos} centavos, which is not a whole number of pesos; fix the catalog price before booking it.`,
    );
  }
  return service.priceCentavos / 100;
}

/** API shape for a catalog row: centavos plus the frontend peso field. */
export function mapServiceRow(service: Service) {
  return {
    id: service.id,
    name: service.name,
    durationMinutes: service.durationMinutes,
    priceCentavos: service.priceCentavos,
    price: service.priceCentavos / 100,
    role: service.role,
    serviceKind: serviceKindForRole(service.role),
    active: service.active,
    sortOrder: service.sortOrder,
  };
}
