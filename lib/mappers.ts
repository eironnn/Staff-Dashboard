// DTO -> frontend type mapping (Module 7). Pure and client-safe.
// Backend returns raw Prisma rows: SCREAMING_SNAKE enums, UTC ISO
// DateTimes, null for absent. Frontend types use camelCase enums,
// Asia/Manila wall-time naive ISO, and optional fields.

import type {
  Announcement,
  Appointment,
  AuditEntry,
  Branch,
  ClinicNotification,
  ClinicSettings,
  DayClose,
  Feedback,
  Invoice,
  LeaveRequest,
  MessageTemplate,
  Owner,
  PermissionOverrides,
  Pet,
  Product,
  ProductBatch,
  PromoCode,
  PurchaseOrder,
  RecurringRule,
  Refund,
  Reminder,
  Service,
  StaffMember,
  StaffRole,
  Supplier,
  TeamMember,
  Thread,
  ThreadMessage,
  TriageCase,
  UserProfile,
  VisitNote,
  WaitingEntry,
  WaitlistEntry,
  Order,
} from './data';
import type { AccessRole, Capability } from './access';

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const manilaFmt = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Manila',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
});

/** UTC ISO -> Asia/Manila wall-time naive ISO (frontend timestamp shape). */
export function toManilaWall(iso: string | null | undefined): string {
  if (!iso) return '';
  if (!iso.endsWith('Z') && !/[+-]\d{2}:\d{2}$/.test(iso)) return iso;
  return manilaFmt.format(new Date(iso)).replace(', ', 'T');
}

export function toManilaWallOpt(
  iso: string | null | undefined,
): string | undefined {
  return iso ? toManilaWall(iso) : undefined;
}

/** Frontend naive Manila wall time -> ISO with +08:00 for the API. */
export function fromManilaWall(wall: string): string {
  if (wall.endsWith('Z') || /[+-]\d{2}:\d{2}$/.test(wall)) return wall;
  return `${wall.length === 16 ? `${wall}:00` : wall}+08:00`;
}

const opt = <T>(v: T | null | undefined): T | undefined =>
  v === null || v === undefined ? undefined : v;

export const APPT_STATUS: Record<string, Appointment['status']> = {
  CONFIRMED: 'confirmed',
  REQUEST_PENDING: 'requestPending',
  BOOKED: 'booked',
  BEING_GROOMED: 'beingGroomed',
  READY_FOR_PICKUP: 'readyForPickup',
  COMPLETED: 'completed',
  CANCELLED: 'cancelled',
};

export function clinicalRole(v: string | null | undefined): StaffRole {
  if (v === 'VET') return 'vet';
  if (v === 'GROOMER') return 'groomer';
  return 'vetAssistant';
}

export function mapAppointment(r: Row): Appointment {
  return {
    id: r.id,
    petId: r.petId,
    serviceId: r.serviceId,
    staffId: r.staffId,
    start: toManilaWall(r.start),
    durationMinutes: r.durationMinutes,
    status: APPT_STATUS[r.status] ?? 'booked',
    price: r.price,
    promoCode: opt(r.promoCode),
    discount:
      typeof r.discountCentavos === 'number' && r.discountCentavos > 0
        ? r.discountCentavos / 100
        : undefined,
    sickPet: !!r.sickPet,
    triageSummary: opt(r.triageSummary),
    notes: opt(r.notes),
    noShowAt: toManilaWallOpt(r.noShowAt),
    groomingIntake: opt(r.groomingIntake),
    cancelNote: opt(r.cancelNote),
    recurringRuleId: opt(r.recurringRuleId),
    petName: r.pet?.name,
    petCode: r.pet?.petCode,
    serviceName: r.serviceName,
    serviceRole: r.serviceKind === 'GROOMING' ? 'groomer' : 'vet',
    staffName: r.staff?.name,
  };
}

export function mapWaitingEntry(r: Row): WaitingEntry {
  return {
    id: r.id,
    appointmentId: r.appointmentId,
    queueNumber: r.queueNumber,
    stage:
      r.stage === 'IN_ROOM' ? 'inRoom' : r.stage === 'DONE' ? 'done' : 'waiting',
    checkedInAt: toManilaWall(r.checkedInAt),
    invoiceId: opt(r.invoiceId),
    visitCountedAt: toManilaWallOpt(r.visitCountedAt),
  };
}

export function mapWaitlistEntry(r: Row): WaitlistEntry {
  return {
    id: r.id,
    petName: r.petName,
    contact: r.contact,
    note: opt(r.note),
    addedAt: toManilaWall(r.addedAt),
    notified: !!r.notified,
  };
}

export function mapRecurringRule(r: Row): RecurringRule {
  return {
    id: r.id,
    label: r.label,
    petId: r.petId,
    serviceId: r.serviceId,
    staffId: r.staffId,
    weekday: r.weekday,
    time: r.time,
    frequency: r.frequency === 'BIWEEKLY' ? 'biweekly' : 'weekly',
    status: r.status === 'PAUSED' ? 'paused' : 'active',
    petName: r.pet?.name,
    petCode: r.pet?.petCode,
    serviceName: r.serviceName,
    serviceRole: r.serviceKind === 'GROOMING' ? 'groomer' : 'vet',
    staffName: r.staff?.name,
  };
}

export function mapVisitNote(r: Row): VisitNote {
  return {
    id: r.id,
    date: r.date,
    vet: r.vet,
    subjective: r.subjective,
    objective: r.objective ?? '',
    assessment: r.assessment,
    plan: r.plan,
    dischargeInstructions: r.dischargeInstructions ?? '',
    consentSigned: !!r.consentSigned,
  };
}

export function mapPet(r: Row): Pet {
  return {
    id: r.id,
    name: r.name,
    species: r.species === 'CAT' ? 'cat' : 'dog',
    breed: r.breed,
    sex: r.sex,
    birthDate: String(r.birthDate).slice(0, 10),
    weightKg: r.weightKg,
    microchip: r.microchip ?? '',
    photoUrl: opt(r.photoUrl),
    allergies: r.allergies ?? [],
    allergyFlags: (r.allergyFlags ?? []).map((f: Row) => ({
      id: f.id,
      allergen: f.allergen,
      severity: String(f.severity).toLowerCase() as Pet['allergyFlags'][number]['severity'],
      note: f.note ?? '',
    })),
    chronicConditions: r.chronicConditions ?? [],
    visits: (r.visits ?? []).map(mapVisitNote),
    vaccinations: (r.vaccinations ?? []).map((v: Row) => ({
      id: v.id,
      name: v.name,
      dateGiven: v.dateGiven,
      dueDate: v.dueDate,
    })),
    labResults: (r.labResults ?? []).map((l: Row) => ({
      id: l.id,
      name: l.name,
      date: l.date,
      result: l.result,
      flag: l.flag === 'ABNORMAL' ? 'abnormal' : 'normal',
    })),
    prescriptions: (r.prescriptions ?? []).map((p: Row) => ({
      id: p.id,
      medication: p.medication,
      dosage: p.dosage,
      instructions: p.instructions,
      date: p.date,
    })),
    weightHistory: (r.weightHistory ?? []).map((w: Row) => ({
      id: w.id,
      date: w.date,
      kg: w.kg,
    })),
    vitals: r.vitals ?? [],
    timeline: (r.timeline ?? []).map((t: Row) => ({
      id: t.id,
      date: t.date,
      title: t.title,
      detail: t.detail,
      role: clinicalRole(t.role),
      staffName: t.staffName,
    })),
    docs: r.docs ?? [],
    petCode: r.petCode,
  };
}

export function mapOwner(r: Row): Owner {
  const pets: Row[] = r.pets ?? [];
  return {
    id: r.id,
    name: r.name,
    phone: r.phone,
    email: r.email ?? '',
    address: r.address ?? '',
    petIds: pets.map((p) => p.id),
    unlinkedPets: r.unlinkedPets ?? [],
    petSummaries: pets.map((p) => ({
      id: p.id,
      name: p.name,
      photoUrl: opt(p.photoUrl),
    })),
    joinedAt: toManilaWall(r.joinedAt),
    visitCount: r.visitCount ?? 0,
    lifetimeSpend: r.lifetimeSpend ?? 0,
    noShows: r.noShows ?? 0,
  };
}

export function mapReminder(r: Row): Reminder {
  return {
    id: r.id,
    petId: r.petId,
    type: String(r.type).toLowerCase() as Reminder['type'],
    label: r.label,
    dueAt: r.dueAt,
    createdAt: toManilaWall(r.createdAt),
    status: r.status === 'SENT' ? 'sent' : 'pending',
    source: opt(r.source),
    dedupeKey: opt(r.dedupeKey),
    petName: r.pet?.name,
  };
}

function initials(name: string): string {
  return name
    .trim()
    .split(/\s+/)
    .map((w) => w[0] ?? '')
    .join('')
    .slice(0, 2)
    .toUpperCase();
}

export function mapStaffMember(r: Row): StaffMember {
  return {
    id: r.id,
    name: r.name,
    role: clinicalRole(r.clinicalRole),
    initials: r.initials ?? initials(r.name),
    photoUrl: opt(r.photoUrl),
    focus: r.focus ?? '',
    years: r.years ?? 0,
    bio: r.bio ?? '',
    contact: r.contact ?? '',
  };
}

export function mapTeamMember(r: Row): TeamMember {
  return {
    ...mapStaffMember(r),
    // Access tier maps distinctly: SUPER_ADMIN/ADMIN rows must never
    // collapse into a clinical role. Their clinical `role` (from a null
    // clinicalRole) is a placeholder; accessRole is authoritative.
    accessRole: recipientRoleOf(r.role),
    status: String(r.status ?? 'ACTIVE').toLowerCase() as TeamMember['status'],
    invitedAt: toManilaWallOpt(r.invitedAt),
    deactivatedAt: toManilaWallOpt(r.deactivatedAt),
    loginEmail: r.email,
  };
}

export function mapTriageCase(r: Row): TriageCase {
  return {
    id: r.id,
    petId: r.petId,
    summary: r.summary,
    urgency: String(r.urgency).toLowerCase() as TriageCase['urgency'],
    recommendation: r.recommendation,
    route:
      r.route === 'HOME_CARE'
        ? 'homeCare'
        : (String(r.route).toLowerCase() as TriageCase['route']),
    createdAt: toManilaWall(r.createdAt),
    reviewStatus: r.reviewStatus === 'REVIEWED' ? 'reviewed' : 'new',
    verdict: r.verdict
      ? (String(r.verdict).toLowerCase() as TriageCase['verdict'])
      : undefined,
    verdictBy: r.verdictBy?.name ?? opt(r.verdictById),
    verdictNote: opt(r.verdictNote),
    verdictAt: toManilaWallOpt(r.verdictAt),
  };
}

const CHAT_AUTHOR: Record<string, ThreadMessage['author']> = {
  AI: 'ai',
  VET_ASSISTANT: 'vetAssistant',
  VET: 'vet',
  GROOMER: 'groomer',
};

export function mapThreadMessage(r: Row): ThreadMessage {
  return {
    id: r.id,
    threadId: r.threadId,
    author: CHAT_AUTHOR[r.author] ?? 'vetAssistant',
    text: r.text,
    at: toManilaWall(r.at),
    kind:
      r.kind === 'TRIAGE_HANDOFF'
        ? 'triageHandoff'
        : (String(r.kind ?? 'TEXT').toLowerCase() as ThreadMessage['kind']),
    petId: opt(r.petId),
    sentByMe: !!r.sentByMe,
    petName: r.pet?.name,
  };
}

export function mapThread(r: Row): Thread {
  const last = r.lastMessage ? mapThreadMessage(r.lastMessage) : undefined;
  return {
    id: r.id,
    title: r.title,
    subtitle: r.subtitle,
    badge: opt(r.badge),
    unread: !!r.unread,
    lastMessage: last ?? {
      id: `${r.id}-empty`,
      threadId: r.id,
      author: 'ai',
      text: '',
      at: toManilaWall(r.createdAt),
      kind: 'system',
      sentByMe: false,
    },
    petId: opt(r.petId),
    clientId: opt(r.clientId),
    assigneeId: opt(r.assigneeId),
    petName: r.pet?.name,
    petCode: r.pet?.petCode,
  };
}

export function mapProduct(r: Row): Product {
  return {
    id: r.id,
    name: r.name,
    price: r.price ?? (r.priceCentavos ?? 0) / 100,
    stock: r.stock,
    restricted: !!r.restricted,
    need: r.need,
    category: r.category,
    photoUrl: opt(r.photoUrl),
    signoff: r.signoff
      ? {
          by: r.signoff.by,
          at: toManilaWall(r.signoff.at),
          byName: r.signoff.byName,
        }
      : r.signoffById
        ? {
            by: r.signoffById,
            at: toManilaWall(r.signoffAt),
            byName: r.signoffBy?.name,
          }
        : undefined,
  };
}

export function mapProductBatch(r: Row): ProductBatch {
  return {
    id: r.id,
    productId: r.productId,
    batchCode: r.batchCode,
    expiry: r.expiry,
    qty: r.qty,
  };
}

export function mapSupplier(r: Row): Supplier {
  return {
    id: r.id,
    name: r.name,
    contact: r.contact,
    phone: r.phone,
    email: r.email,
    active: r.active !== false,
    productIds:
      r.productIds ??
      (r.products ?? []).map((p: Row) => p.productId ?? p.id),
  };
}

export function mapPurchaseOrder(r: Row): PurchaseOrder {
  return {
    id: r.id,
    supplierId: r.supplierId,
    lines: (r.lines ?? []).map((l: Row) => ({
      productId: l.productId,
      qty: l.qty,
      unitPrice: l.unitPrice ?? (l.unitPriceCentavos ?? 0) / 100,
    })),
    status: String(r.status).toLowerCase() as PurchaseOrder['status'],
    createdAt: toManilaWall(r.createdAt),
  };
}

const ORDER_STATUS: Record<string, Order['status']> = {
  PENDING_PAYMENT: 'pendingPayment',
  PAID: 'paid',
  PREPARING: 'preparing',
  READY_FOR_PICKUP: 'readyForPickup',
  PICKED_UP: 'pickedUp',
  CANCELLED: 'cancelled',
};

export function mapOrder(r: Row): Order {
  return {
    id: r.id,
    placedAt: toManilaWall(r.placedAt),
    lines: (r.lines ?? []).map((l: Row) => ({
      productId: l.productId,
      qty: l.qty,
      unitPrice: l.unitPrice ?? (l.unitPriceCentavos ?? 0) / 100,
    })),
    status: ORDER_STATUS[r.status] ?? (r.status as Order['status']) ?? 'paid',
    pickupCode: r.pickupCode,
    method: r.method,
    clientId: opt(r.clientId),
    clientName: opt(r.clientName),
    promoCode: opt(r.promoCode),
    discount:
      typeof r.discountCentavos === 'number' && r.discountCentavos > 0
        ? r.discountCentavos / 100
        : undefined,
    total:
      typeof r.totalCentavos === 'number'
        ? r.totalCentavos / 100
        : typeof r.total === 'number'
          ? r.total
          : undefined,
    paidAt: toManilaWallOpt(r.paidAt),
  };
}

export function mapInvoice(r: Row): Invoice {
  return {
    id: r.id,
    ownerId: r.ownerId ?? '',
    petName: r.petName,
    visitDate: r.visitDate,
    description: r.description,
    amount: r.amount,
    status: String(r.effectiveStatus ?? r.status).toLowerCase() as Invoice['status'],
    issuedAt: toManilaWall(r.issuedAt),
    dueAt: toManilaWall(r.dueAt),
    paidAt: toManilaWallOpt(r.paidAt),
    method: r.method
      ? (String(r.method).toLowerCase() as Invoice['method'])
      : undefined,
    spendCountedAt: toManilaWallOpt(r.spendCountedAt),
  };
}

export function mapRefund(r: Row): Refund {
  return {
    id: r.id,
    orderId: r.orderId,
    amount: r.amount ?? (r.amountCentavos ?? 0) / 100,
    reason: r.reason,
    at: toManilaWall(r.at),
    by: r.by,
  };
}

export function mapDayClose(r: Row | null | undefined): DayClose | null {
  if (!r) return null;
  return { at: toManilaWall(r.at), by: r.by };
}

export function mapAnnouncement(r: Row): Announcement {
  return {
    id: r.id,
    title: r.title,
    body: r.body,
    audience:
      r.audience === 'AWAITING_PICKUP' || r.audience === 'awaiting-pickup'
        ? 'awaiting-pickup'
        : r.audience === 'APP_USERS' || r.audience === 'app-users'
          ? 'app-users'
          : 'all',
    channel:
      r.channel === 'SMS' || r.channel === 'sms'
        ? 'sms'
        : r.channel === 'EMAIL' || r.channel === 'email'
          ? 'email'
          : r.channel === 'PUSH' || r.channel === 'push'
            ? 'push'
            : 'in-app',
    status: String(r.status).toLowerCase() as Announcement['status'],
    createdAt: toManilaWall(r.createdAt),
    sentAt: toManilaWallOpt(r.sentAt),
    scheduledFor: opt(r.scheduledFor),
    audienceCount: opt(r.audienceCount),
  };
}

export function mapNotification(r: Row): ClinicNotification {
  return {
    id: r.id,
    kind: String(r.kind).toLowerCase() as ClinicNotification['kind'],
    title: r.title,
    body: r.body,
    at: toManilaWall(r.at),
    read: !!r.read,
    href: r.href,
    urgent: opt(r.urgent),
    reminderScope: r.reminderScope
      ? (String(r.reminderScope).toLowerCase() as 'clinical' | 'grooming')
      : undefined,
    actorId: opt(r.actorId),
    recipientUserId: opt(r.recipientUserId),
    recipientRole: recipientRoleOf(r.recipientRole),
    sourceRef: opt(r.sourceRef),
    event: opt(r.event),
  };
}

/** Backend AccessRole (SUPER_ADMIN/ADMIN/DOCTOR/STAFF_GROOMER) or an
 *  already-mapped frontend role -> frontend AccessRole; absent stays absent. */
function recipientRoleOf(v: unknown): AccessRole | undefined {
  switch (v) {
    case 'SUPER_ADMIN':
    case 'superAdmin':
      return 'superAdmin';
    case 'ADMIN':
    case 'admin':
      return 'admin';
    case 'DOCTOR':
    case 'vet':
      return 'vet';
    case 'STAFF_GROOMER':
    case 'staffGroomer':
      return 'staffGroomer';
    default:
      return undefined;
  }
}

export function mapTemplate(r: Row): MessageTemplate {
  return {
    id: r.id,
    name: r.name,
    channel:
      r.channel === 'PUSH' || r.channel === 'Push'
        ? 'Push'
        : r.channel === 'BOTH' || r.channel === 'Both'
          ? 'Both'
          : 'SMS',
    category: r.category,
    body: r.body,
  };
}

export function templateChannelToApi(
  c: MessageTemplate['channel'],
): string {
  return c === 'Push' ? 'PUSH' : c === 'Both' ? 'BOTH' : 'SMS';
}

export function mapLeaveRequest(r: Row): LeaveRequest {
  return {
    id: r.id,
    memberId: r.memberId,
    memberName: r.memberName,
    kind: r.kind === 'SHIFT_SWAP' || r.kind === 'shiftSwap' ? 'shiftSwap' : 'leave',
    startDate: r.startDate,
    endDate: r.endDate,
    reason: r.reason,
    status: String(r.status).toLowerCase() as LeaveRequest['status'],
    decidedBy: opt(r.decidedBy),
    decidedAt: toManilaWallOpt(r.decidedAt),
  };
}

export function mapBranch(r: Row): Branch {
  return {
    id: r.id,
    name: r.name,
    address: r.address,
    phone: r.phone,
    hours: r.hours,
  };
}

export function mapFeedback(r: Row): Feedback {
  return {
    id: r.id,
    ownerId: r.ownerId ?? '',
    petName: r.petName,
    rating: r.rating as Feedback['rating'],
    comment: r.comment,
    createdAt: toManilaWall(r.createdAt),
    serviceId: opt(r.serviceId),
  };
}

export function mapAuditEntry(r: Row): AuditEntry {
  return {
    id: r.id,
    at: toManilaWall(r.at),
    actor: r.actorName ?? r.actor ?? '',
    action: r.action,
    target: r.target,
    detail: r.detail,
  };
}

export function mapSettings(r: Row): ClinicSettings {
  // Accept both the flat Prisma row and a nested view if the API adds one.
  if (r.clinic && r.booking && r.notifications) {
    return {
      clinic: r.clinic,
      booking: r.booking,
      notifications: r.notifications,
      appearance: r.appearance ?? 'system',
    };
  }
  return {
    clinic: {
      name: r.clinicName ?? '',
      phone: r.clinicPhone ?? '',
      address: r.clinicAddress ?? '',
      hours: r.clinicHours ?? '',
    },
    booking: {
      slotMinutes: r.slotMinutes ?? 30,
      reminderLeadHours: r.reminderLeadHours ?? 24,
    },
    notifications: {
      bookingRequests: r.notifBookingRequests ?? true,
      triageAlerts: r.notifTriageAlerts ?? true,
      pickupReady: r.notifPickupReady ?? true,
    },
    appearance: (r.appearance ?? 'system') as ClinicSettings['appearance'],
  };
}

export function mapProfile(r: Row): UserProfile {
  return {
    name: r.name ?? '',
    email: r.email ?? '',
    phone: r.phone ?? r.contact ?? '',
    appearance:
      r.appearance === 'light' || r.appearance === 'dark'
        ? r.appearance
        : 'system',
  };
}

export function mapPermissionOverrides(
  r: Row | null | undefined,
): PermissionOverrides {
  if (!r) return {};
  const src = (r.overrides ?? r.permissionOverrides ?? r) as Row;
  const out: PermissionOverrides = {};
  for (const [cap, cell] of Object.entries(src)) {
    if (cell && typeof cell === 'object') {
      const c = cell as Row;
      const mapped: Partial<Record<'vet' | 'staffGroomer', boolean>> = {};
      const vet = c.vet ?? c.DOCTOR;
      const staff = c.staffGroomer ?? c.STAFF_GROOMER;
      if (typeof vet === 'boolean') mapped.vet = vet;
      if (typeof staff === 'boolean') mapped.staffGroomer = staff;
      if (Object.keys(mapped).length) out[cap as Capability] = mapped;
    }
  }
  return out;
}

/** Catalog row (GET /services): priceCentavos is authoritative. */
export function mapService(r: Row): Service {
  return {
    id: r.id,
    name: r.name,
    durationMinutes: r.durationMinutes,
    price:
      typeof r.priceCentavos === 'number' ? r.priceCentavos / 100 : (r.price ?? 0),
    role: clinicalRole(r.role),
    active: r.active !== false,
    sortOrder: typeof r.sortOrder === 'number' ? r.sortOrder : undefined,
  };
}

/** Promo code row (GET /billing/promo-codes) with discount terms. */
export function mapPromoCode(r: Row): PromoCode {
  return {
    code: r.code,
    label: r.label,
    detail: r.detail,
    discountType: r.discountType === 'FIXED' ? 'fixed' : 'percent',
    discountValue:
      typeof r.discountValue === 'number'
        ? r.discountType === 'FIXED'
          ? r.discountValue / 100
          : r.discountValue
        : undefined,
    serviceId: opt(r.serviceId),
    oncePerPet: r.oncePerPet === true,
    active: r.active !== false,
    remainingUses:
      typeof r.remainingUses === 'number' ? r.remainingUses : null,
    expiresAt: toManilaWallOpt(r.expiresAt),
  };
}

/** Derive a catalog entry for a service id seen on appointments/rules. */
export function derivedService(
  id: string,
  name: string | undefined,
  kind: string | undefined,
  durationMinutes: number,
  price: number,
): Service {
  return {
    id,
    name: name ?? id,
    durationMinutes: durationMinutes || 30,
    price: price || 0,
    role: kind === 'GROOMING' ? 'groomer' : 'vet',
    // Historical snapshot only — never bookable.
    active: false,
  };
}

export type { AccessRole };


/** Single medical-record row mappers (create responses). */
export function mapVaccination(r: Row) {
  return { id: r.id, name: r.name, dateGiven: r.dateGiven, dueDate: r.dueDate };
}
export function mapLabResult(r: Row) {
  return {
    id: r.id, name: r.name, date: r.date, result: r.result,
    flag: r.flag === 'ABNORMAL' || r.flag === 'abnormal' ? 'abnormal' as const : 'normal' as const,
  };
}
export function mapPrescription(r: Row) {
  return {
    id: r.id, medication: r.medication, dosage: r.dosage,
    instructions: r.instructions, date: r.date,
  };
}
export function mapWeightEntry(r: Row) {
  return { id: r.id, date: r.date, kg: r.kg };
}
export function mapAllergyFlag(r: Row) {
  return {
    id: r.id, allergen: r.allergen,
    severity: String(r.severity).toLowerCase() as 'mild' | 'moderate' | 'severe',
    note: r.note ?? '',
  };
}
export function mapTimelineEntry(r: Row) {
  return {
    id: r.id, date: r.date, title: r.title, detail: r.detail,
    role: clinicalRole(r.role), staffName: r.staffName,
  };
}
