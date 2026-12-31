// ---------------------------------------------------------------------------
// CarePaws staff dashboard — data layer.
//
// Types mirror carepawsDesign/lib/data/models.dart. Seed content mirrors
// carepawsDesign/lib/data/seed.dart (same shape, same copy).
//
// NOTE: seed-backed demo data. The Flutter app has no backend — it keeps
// everything on-device — so this dashboard is intentionally NOT
// live-connected. When a real backend exists, replace the bodies of the
// get* functions below with API calls. Keep the exported signatures and
// return types stable: they are the contract the pages are built against.
// ---------------------------------------------------------------------------

// AccessRole lives in lib/access.ts (client-safe, pure). Type-only import:
// no runtime cycle (access.ts imports DemoUser from here as a type only).
import type { AccessRole, Capability } from './access';

export type Species = 'dog' | 'cat';
export type StaffRole = 'vet' | 'vetAssistant' | 'groomer';
export type ApptStatus =
  | 'confirmed'
  | 'requestPending'
  | 'booked'
  | 'beingGroomed'
  | 'readyForPickup'
  | 'completed'
  | 'cancelled';
export type OrderStatus =
  | 'pendingPayment'
  | 'paid'
  | 'preparing'
  | 'readyForPickup'
  | 'pickedUp'
  | 'cancelled';
export type TriageRoute = 'book' | 'chat' | 'homeCare' | 'emergency';
export type Urgency = 'low' | 'moderate' | 'high' | 'urgent';

export interface Vital {
  label: string;
  value: string;
  unit: string;
  icon: string;
}
export interface TimelineEntry {
  id: string;
  date: string;
  title: string;
  detail: string;
  role: StaffRole;
  staffName: string;
}
export interface PetDoc {
  name: string;
  kind: string;
  date: string;
  sizeKb: number;
}

// ---------------------------------------------------------------------------
// Phase K: pet medical records (K1). Demo only — simulated clinical seed
// data; every screen that renders it carries a demo label.
// ---------------------------------------------------------------------------

/** One clinical visit with a SOAP note, discharge instructions, and a
 * consent-form record. */
export interface VisitNote {
  id: string;
  /** YYYY-MM-DD visit date. */
  date: string;
  /** Staff member name who recorded the visit. */
  vet: string;
  subjective: string;
  objective: string;
  assessment: string;
  plan: string;
  dischargeInstructions: string;
  consentSigned: boolean;
}

export interface Vaccination {
  id: string;
  name: string;
  /** YYYY-MM-DD date given. */
  dateGiven: string;
  /** YYYY-MM-DD due date. */
  dueDate: string;
}

export interface LabResult {
  id: string;
  name: string;
  /** YYYY-MM-DD. */
  date: string;
  result: string;
  flag: 'normal' | 'abnormal';
}

export interface Prescription {
  id: string;
  medication: string;
  dosage: string;
  instructions: string;
  /** YYYY-MM-DD. */
  date: string;
}

export interface WeightEntry {
  /** Row id when hydrated/created via the API; seed rows may lack it. */
  id?: string;
  /** YYYY-MM-DD. */
  date: string;
  kg: number;
}

export type AllergySeverity = 'mild' | 'moderate' | 'severe';
/** Allergy with severity and a note — surfaced as flags on the pet
 * profile and on triage/booking rows for the pet. */
export interface AllergyFlag {
  id?: string;
  allergen: string;
  severity: AllergySeverity;
  note: string;
}

/** Form payload for addVisitNote / updateVisitNote. */
export interface VisitNoteInput {
  date: string;
  vet: string;
  subjective: string;
  objective: string;
  assessment: string;
  plan: string;
  dischargeInstructions: string;
  consentSigned: boolean;
}

export type MedicalRecordKind =
  | 'vaccination'
  | 'labResult'
  | 'prescription'
  | 'weightEntry'
  | 'allergyFlag'
  | 'timelineEntry';

export interface MedicalRecordInputs {
  vaccination: { name: string; dateGiven: string; dueDate: string };
  labResult: {
    name: string;
    date: string;
    result: string;
    flag: LabResult['flag'];
  };
  prescription: {
    medication: string;
    dosage: string;
    instructions: string;
    date: string;
  };
  weightEntry: { date: string; kg: number };
  allergyFlag: { allergen: string; severity: AllergySeverity; note?: string };
  timelineEntry: { date: string; title: string; detail: string };
}

export interface MedicalRecords {
  vaccination: Vaccination;
  labResult: LabResult;
  prescription: Prescription;
  weightEntry: WeightEntry;
  allergyFlag: AllergyFlag;
  timelineEntry: TimelineEntry;
}

export interface Pet {
  id: string;
  name: string;
  species: Species;
  breed: string;
  sex: string;
  birthDate: string;
  weightKg: number;
  microchip: string;
  /** Local HD photo (public/img/pets). Absent/failed → gradient+initials tile. */
  photoUrl?: string;
  allergies: string[];
  allergyFlags: AllergyFlag[];
  chronicConditions: string[];
  visits: VisitNote[];
  vaccinations: Vaccination[];
  labResults: LabResult[];
  prescriptions: Prescription[];
  weightHistory: WeightEntry[];
  vitals: Vital[];
  timeline: TimelineEntry[];
  docs: PetDoc[];
  petCode: string;
}
export interface StaffMember {
  id: string;
  name: string;
  role: StaffRole;
  initials: string;
  /** Local HD portrait (public/img/users). New members fall back to initials. */
  photoUrl?: string;
  focus: string;
  years: number;
  bio: string;
  contact: string;
}

// ---------------------------------------------------------------------------
// Phase F: role model. AccessRole (superAdmin/admin/vet/staffGroomer) is
// separate from the clinical StaffRole above — see plan §1.1. Demo-only: a
// backend replaces getCurrentUser() with a session lookup and keeps these
// signatures.
// ---------------------------------------------------------------------------

/** The signed-in demo account. Super Admin and Admin (Joanne) have no
 *  clinical staffId; their protected rows live only in teamMembers. */
export interface DemoUser {
  role: AccessRole;
  staffId: string | null;
  name: string;
  /** Local HD portrait (public/img/users). Absent → gradient+initials tile. */
  photoUrl?: string;
}

export type TeamMemberStatus = 'active' | 'invited' | 'deactivated';

/** StaffMember plus admin-workspace lifecycle. */
export interface TeamMember extends StaffMember {
  /** Access tier of this row. Distinct from the clinical `role` above:
   *  'superAdmin'/'admin' rows are protected (see canManageTeamMember in
   *  lib/access.ts) and their clinical `role` is a placeholder that must
   *  never be displayed as their access role. Absent on legacy clinical
   *  rows constructed before this field existed. */
  accessRole?: AccessRole;
  status: TeamMemberStatus;
  invitedAt?: string;
  deactivatedAt?: string;
  /** Demo login email for the account chooser (seed-stage only). */
  loginEmail?: string;
}

/**
 * Result of inviting (or resending an invite to) a team member. The
 * one-time accept token is present only in the live API response —
 * shown to the admin once to share as a link, never stored client-side
 * and absent in seed mode (no email is ever sent).
 */
export interface InviteResult extends TeamMember {
  inviteToken?: string;
  /** Full one-time Supabase Auth accept link (invite-staff Edge
   *  Function), shown once to copy/share. Preferred over building a
   *  link from inviteToken, which only the legacy NestJS flow could
   *  redeem. */
  inviteLink?: string;
  /** ISO instant the accept link stops working (invite/resend + 7 days). */
  inviteExpiresAt?: string;
}

/** Append-only activity/audit entry. Timestamps are Asia/Manila local ISO. */
export interface AuditEntry {
  id: string;
  at: string;
  actor: string;
  action: string;
  target: string;
  detail: string;
}

export type AnnouncementStatus = 'draft' | 'scheduled' | 'sent';

/** Audience labels for the announcement composer. */
export const ANNOUNCEMENT_AUDIENCE_LABEL: Record<Announcement['audience'], string> = {
  all: 'All app users',
  'app-users': 'Pet owners with upcoming appointments',
  'awaiting-pickup': 'Customers awaiting pickup',
};

/** Recorded delivery channel (Slice C). Only in-app is actually
 *  delivered; sms/email/push are recorded state until a provider is
 *  connected — UI copy labels them honestly. */
export type AnnouncementChannel = 'in-app' | 'sms' | 'email' | 'push';

export const ANNOUNCEMENT_CHANNEL_LABEL: Record<AnnouncementChannel, string> = {
  'in-app': 'Customer app banner',
  sms: 'SMS',
  email: 'Email',
  push: 'Push notification',
};

/** Clinical access roles (admin is fixed and never appears here). */
export type ClinicalRole = 'vet' | 'staffGroomer';

/**
 * Admin-set permission overrides for clinical roles (roles editor).
 * Sparse: absent capabilities fall back to the base matrix. Replaced
 * wholesale by savePermissions. Consulted by can() in lib/access.ts.
 */
export type PermissionOverrides = Partial<
  Record<Capability, Partial<Record<ClinicalRole, boolean>>>
>;

export interface Announcement {
  id: string;
  title: string;
  body: string;
  audience: 'all' | 'app-users' | 'awaiting-pickup';
  channel: AnnouncementChannel;
  status: AnnouncementStatus;
  createdAt: string;
  sentAt?: string;
  scheduledFor?: string;
  /** Seeded demo audience size, shown on sent announcements. */
  audienceCount?: number;
}

/** Notification channel for the Phase H notification center. */
export type NotificationKind =
  | 'booking'
  | 'triage'
  | 'inbox'
  | 'order'
  | 'inventory'
  | 'reminder'
  | 'announcement'
  | 'team';

/** All notification kinds, in stable UI order. */
export const NOTIFICATION_KINDS = [
  'booking',
  'triage',
  'inbox',
  'order',
  'inventory',
  'reminder',
  'announcement',
  'team',
] as const;

export interface ClinicNotification {
  id: string;
  kind: NotificationKind;
  title: string;
  body: string;
  /** Asia/Manila wall-time ISO. */
  at: string;
  read: boolean;
  /** Deep link the notification opens. */
  href: string;
  /** Triage notifications: only urgent ones reach the vet. */
  urgent?: boolean;
  /** Reminder notifications: which half of the clinic they belong to. */
  reminderScope?: 'clinical' | 'grooming';
  /** Backend-generated rows (slice C): who caused it. A non-admin
   *  actor does not see their own action echoed back. */
  actorId?: string;
  /** Addressed to one user (leave decision, thread assignment):
   *  only they (and admin) see it, whatever the kind. */
  recipientUserId?: string;
  /** Addressed to one role (grooming booking -> staffGroomer):
   *  that role (and admin) sees it instead of the kind table. */
  recipientRole?: AccessRole;
  /** "<entity>:<id>" the row was generated from, e.g. "order:o1". */
  sourceRef?: string;
  /** Transition that generated it, e.g. "order-ready". */
  event?: string;
}
export interface Service {
  id: string;
  name: string;
  durationMinutes: number;
  price: number;
  role: StaffRole;
  /** Catalog active flag (Slice C admin CRUD); absent = active.
   *  Inactive services stay listed for admin/history but cannot be
   *  booked. */
  active?: boolean;
  sortOrder?: number;
}

/** Admin create/edit service payload (price in whole pesos). */
export interface ServiceInput {
  name: string;
  durationMinutes: number;
  price: number;
  role: StaffRole;
  sortOrder?: number;
  active?: boolean;
}
export interface GroomingIntake {
  size: string;
  coat: string;
  notes: string;
}
export interface Appointment {
  id: string;
  petId: string;
  serviceId: string;
  staffId: string;
  start: string;
  durationMinutes: number;
  status: ApptStatus;
  price: number;
  /** Promo code redeemed at creation (Slice C). */
  promoCode?: string;
  /** Discount in pesos; price + discount = catalog price. */
  discount?: number;
  sickPet: boolean;
  triageSummary?: string;
  /** Free-text staff note from the create-appointment form. */
  notes?: string;
  /** Asia/Manila wall-time ISO when marked no-show (Slice B counters). */
  noShowAt?: string;
  groomingIntake?: GroomingIntake;
  cancelNote?: string;
  /** Set on occurrences generated from a RecurringRule (never on real seed rows). */
  recurringRuleId?: string;
  /** Denormalized display fields from the API (Module 7); client screens
   * prefer these over seed-store lookups, which only know seed ids. */
  petName?: string;
  petPhotoUrl?: string;
  petCode?: string;
  serviceName?: string;
  serviceRole?: StaffRole;
  staffName?: string;
}
export interface Product {
  id: string;
  name: string;
  price: number;
  stock: number;
  restricted: boolean;
  /** Legacy need label (kept for compat; the UI shows category). */
  need: string;
  /** Phase L taxonomy: one of PRODUCT_CATEGORIES. */
  category: string;
  /** Per-product photo override (public/img/products). Falls back to the
   * category photo via productPhoto(). */
  photoUrl?: string;
  /** Vet sign-off releasing a restricted product. */
  signoff?: { by: string; at: string; byName?: string };
}

/** Phase L: the 8 inventory categories, in stable display order. */
export const PRODUCT_CATEGORIES = [
  'food',
  'vaccines',
  'vitamins & supplements',
  'shampoo & grooming',
  'flea & tick',
  'ear & eye care',
  'dental',
  'toys',
] as const;

export const PRODUCT_CATEGORY_LABEL: Record<string, string> = {
  food: 'Food',
  vaccines: 'Vaccines',
  'vitamins & supplements': 'Vitamins & supplements',
  'shampoo & grooming': 'Shampoo & grooming',
  'flea & tick': 'Flea & tick',
  'ear & eye care': 'Ear & eye care',
  dental: 'Dental',
  toys: 'Toys',
};

/** One HD photo per category (public/img/products) — the per-product
 * fallback when a product has no photoUrl override. */
export const PRODUCT_CATEGORY_PHOTO: Record<string, string> = {
  food: '/img/products/dog-food.jpg',
  vaccines: '/img/products/vaccine.jpg',
  'vitamins & supplements': '/img/products/vitamins.jpg',
  'shampoo & grooming': '/img/products/dog-shampoo.jpg',
  'flea & tick': '/img/products/flea-tick.jpg',
  'ear & eye care': '/img/products/ear-eye.jpg',
  dental: '/img/products/dental-chews.jpg',
  toys: '/img/products/dog-toy.jpg',
};

/** Photo for a product: per-product override first, then the category
 * photo. Returns undefined when neither exists (UI falls back to icon). */
export function productPhoto(p: Product): string | undefined {
  return p.photoUrl ?? PRODUCT_CATEGORY_PHOTO[p.category];
}

/** Legacy `need` label → category (for addProduct calls that predate the
 * category picker). */
const NEED_TO_CATEGORY: Record<string, string> = {
  Food: 'food',
  Medicine: 'vaccines',
  Grooming: 'shampoo & grooming',
  Toys: 'toys',
  Accessories: 'toys',
};

/** Category → legacy `need` label (kept for compat display). */
export const CATEGORY_TO_NEED: Record<string, string> = {
  food: 'Food',
  vaccines: 'Medicine',
  'vitamins & supplements': 'Medicine',
  'shampoo & grooming': 'Grooming',
  'flea & tick': 'Medicine',
  'ear & eye care': 'Medicine',
  dental: 'Grooming',
  toys: 'Toys',
};

/** Resolve the stored category for a new product: explicit category wins,
 * otherwise map the legacy need label. */
export function resolveProductCategory(input: { need: string; category?: string }): string {
  const c = input.category?.trim();
  if (c) return c;
  return NEED_TO_CATEGORY[input.need.trim()] ?? 'food';
}

// ---------------------------------------------------------------------------
// Phase K3: inventory expansions — batch expiry watch, suppliers, purchase
// orders. Demo only; expired batches are flagged, never auto-deleted.
// ---------------------------------------------------------------------------

/** One physical batch of a product, tracked for expiry. */
export interface ProductBatch {
  id: string;
  productId: string;
  batchCode: string;
  /** YYYY-MM-DD expiry date. */
  expiry: string;
  qty: number;
}

/** A supplier of one or more inventory products. */
export interface Supplier {
  id: string;
  name: string;
  contact: string;
  phone: string;
  email: string;
  /** Product ids this supplier provides. */
  productIds: string[];
  /** Deactivated suppliers keep PO history but take no new POs. */
  active?: boolean;
}

/** Admin create/edit supplier payload. */
export interface SupplierInput {
  name: string;
  contact: string;
  phone: string;
  email: string;
  productIds?: string[];
  active?: boolean;
}

export type PurchaseOrderStatus = 'draft' | 'sent' | 'received';

export const PURCHASE_ORDER_STATUS_LABEL: Record<PurchaseOrderStatus, string> = {
  draft: 'Draft',
  sent: 'Sent',
  received: 'Received',
};

export interface PurchaseOrderLine {
  productId: string;
  qty: number;
  /** Peso unit price locked at order time. */
  unitPrice: number;
}

/** A purchase order to a supplier. Marking a sent order received adds the
 * line quantities to product stock (undoable within 8s in the UI). */
export interface PurchaseOrder {
  id: string;
  supplierId: string;
  lines: PurchaseOrderLine[];
  status: PurchaseOrderStatus;
  /** Asia/Manila wall-time ISO. */
  createdAt: string;
}

// ---------------------------------------------------------------------------
// Phase K4: reminder message templates (two-way SMS/push, demo-labeled).
// Sending is simulated — the UI carries the demo note.
// ---------------------------------------------------------------------------

export type TemplateChannel = 'SMS' | 'Push' | 'Both';

export const TEMPLATE_CHANNEL_LABEL: Record<TemplateChannel, string> = {
  SMS: 'SMS',
  Push: 'Push',
  Both: 'SMS + Push',
};

/** Message template with {{petName}} / {{ownerName}} / {{date}} placeholders. */
export interface MessageTemplate {
  id: string;
  name: string;
  channel: TemplateChannel;
  category: string;
  body: string;
}

/** Template category options for the composer/editor. */
export const TEMPLATE_CATEGORIES = [
  'Appointments',
  'Health',
  'Orders',
  'Grooming',
  'Re-engagement',
] as const;

// ---------------------------------------------------------------------------
// Phase K5/K6: feedback, leave & shift-swap requests, branches.
// ---------------------------------------------------------------------------

/** Client feedback with a 1–5 star rating (analytics; text+color, never color alone). */
export interface Feedback {
  id: string;
  ownerId: string;
  /** Pet name as given; may not map to a patient record. */
  petName: string;
  rating: 1 | 2 | 3 | 4 | 5;
  comment: string;
  /** Asia/Manila wall-time ISO. Seed-relative. */
  createdAt: string;
  /** Optional link to the service the visit was for. */
  serviceId?: string;
}

export interface FeedbackSummary {
  total: number;
  /** Mean rating, rounded to one decimal. 0 when there is no feedback. */
  average: number;
  /** Count per star value. */
  distribution: Record<1 | 2 | 3 | 4 | 5, number>;
}

/** Leave & shift-swap request (admin-only approvals). */
export type LeaveKind = 'leave' | 'shiftSwap';

export const LEAVE_KIND_LABEL: Record<LeaveKind, string> = {
  leave: 'Leave',
  shiftSwap: 'Shift swap',
};

export type LeaveStatus = 'pending' | 'approved' | 'declined';

export const LEAVE_STATUS_LABEL: Record<LeaveStatus, string> = {
  pending: 'Pending',
  approved: 'Approved',
  declined: 'Declined',
};

export interface LeaveRequestInput {
  kind: LeaveKind;
  startDate: string;
  endDate: string;
  reason: string;
}

export interface LeaveRequest {
  id: string;
  memberId: string;
  memberName: string;
  kind: LeaveKind;
  /** YYYY-MM-DD (inclusive). */
  startDate: string;
  /** YYYY-MM-DD (inclusive). */
  endDate: string;
  reason: string;
  status: LeaveStatus;
  /** Admin display name that decided, if decided. */
  decidedBy?: string;
  /** Asia/Manila wall-time ISO, if decided. */
  decidedAt?: string;
}

/** Clinic branch (admin-editable phone + hours). */
export interface Branch {
  id: string;
  name: string;
  address: string;
  phone: string;
  hours: string;
}
export interface OrderLine {
  productId: string;
  qty: number;
  unitPrice: number;
}
export interface Order {
  id: string;
  placedAt: string;
  lines: OrderLine[];
  status: OrderStatus;
  pickupCode: string;
  method: string;
  /** Buyer client when known (staff-created orders). */
  clientId?: string;
  clientName?: string;
  /** Promo code redeemed at creation (Slice C). */
  promoCode?: string;
  /** Discount in pesos. */
  discount?: number;
  /** Applied (payable) total in pesos, stored at creation. */
  total?: number;
  /** Asia/Manila wall-time ISO when payment was recorded. */
  paidAt?: string;
}

/** Staff-created order payload: product + qty lines only; prices are
 *  always derived from the product rows, never sent by the client. */
export interface OrderInput {
  clientId?: string;
  lines: { productId: string; qty: number }[];
  /** Optional promo code; discount computed server-side. */
  promoCode?: string;
}
export type ReviewStatus = 'new' | 'reviewed';
export type Verdict = 'confirmed' | 'adjusted' | 'dismissed';
export interface TriageCase {
  id: string;
  petId: string;
  summary: string;
  urgency: Urgency;
  recommendation: string;
  route: TriageRoute;
  createdAt: string;
  reviewStatus: ReviewStatus;
  verdict?: Verdict;
  verdictBy?: string;
  verdictNote?: string;
  verdictAt?: string;
}
/** Staff-entered triage creation payload. recommendation/route are the
 *  AI suggestion fields (suggestion only, no live model); omitted, the
 *  default suggestion for the urgency applies. */
/** Staff create-appointment payload. Price/duration/name derive from
 *  the service catalog server-side; start is Asia/Manila wall time.
 *  The booking starts requestPending — confirm/decline decides it. */
export interface AppointmentInput {
  petId: string;
  serviceId: string;
  staffId: string;
  start: string;
  notes?: string;
  sickPet?: boolean;
  /** Optional promo code; discount computed server-side. */
  promoCode?: string;
}

/** Staff create-recurring-rule payload (weekday 0=Mon … 6=Sun,
 *  time 24h 'HH:MM' clinic-local). Label derives when blank. */
export interface RecurringRuleInput {
  petId: string;
  serviceId: string;
  staffId: string;
  weekday: number;
  time: string;
  frequency: RecurringFrequency;
  label?: string;
}

/** Staff start-thread payload: subject + opening staff message. */
export interface ThreadInput {
  clientId: string;
  petId?: string;
  subject: string;
  message: string;
}

export interface TriageCaseInput {
  petId: string;
  summary: string;
  urgency: Urgency;
  recommendation?: string;
  route?: TriageRoute;
}

export function defaultTriageSuggestion(urgency: Urgency): {
  recommendation: string;
  route: TriageRoute;
} {
  switch (urgency) {
    case 'low':
      return {
        recommendation:
          'Monitor at home and watch for changes — book a visit if it worsens.',
        route: 'homeCare',
      };
    case 'moderate':
      return {
        recommendation: 'Chat with the clinic so the team can advise on next steps.',
        route: 'chat',
      };
    case 'high':
      return {
        recommendation: 'Book a visit at the clinic — a vet should take a look.',
        route: 'book',
      };
    case 'urgent':
      return {
        recommendation: 'Call the clinic now — this needs urgent attention.',
        route: 'emergency',
      };
  }
}

export type ChatAuthor = 'ai' | 'vetAssistant' | 'vet' | 'groomer';
export type ChatKind = 'text' | 'image' | 'triageHandoff' | 'system';
export interface ThreadMessage {
  id: string;
  threadId: string;
  author: ChatAuthor;
  text: string;
  at: string;
  kind: ChatKind;
  petId?: string;
  /** True for the customer's own messages (mirrors the app: author stays the thread's role). */
  sentByMe: boolean;
  /** Denormalized from the API (Module 7). */
  petName?: string;
}
export interface Thread {
  id: string;
  title: string;
  subtitle: string;
  badge?: string;
  unread: boolean;
  lastMessage: ThreadMessage;
  petId?: string;
  /** Client the thread is with, when staff started it. */
  clientId?: string;
  /** Staff member id the thread is assigned to. */
  assigneeId?: string;
  /** Denormalized from the API (Module 7). */
  petName?: string;
  petCode?: string;
}

/** Display name per author role for the seed-stage single-user inbox. */
export const AUTHOR_LABEL: Record<ChatAuthor, string> = {
  ai: 'CarePaws AI',
  vetAssistant: 'Miguel Cruz',
  vet: 'Dr. Rafael Alvarez',
  groomer: 'Ana Reyes',
};

/** Staff quick replies, seeded from carepawsDesign/lib/services/staff_replies.dart topics. */
export const QUICK_REPLIES: Record<StaffRole, string[]> = {
  groomer: [
    'No appointment needed for nails — walk in any time before 5 PM and we\u2019ll fit them in. Takes about 15 minutes!',
    'A full groom is \u20B11,450 — bath, cut, nails and ears, about 2 hours. Which day suits you?',
    'Grooming walk-ins are welcome any time before 5 PM.',
  ],
  vetAssistant: [
    'No problem — tell me which visit to cancel and I\u2019ll free the slot, no charge.',
    'I\u2019ll hold a slot and confirm here — which day works for you?',
    'I\u2019ll flag this to Dr. Alvarez and get back to you here.',
    'We\u2019re at Unit 12, Greenhills Shopping Centre, Shaw Blvd — open Mon\u2013Sat, 9:00 AM to 6:00 PM.',
  ],
  vet: [
    'Thanks — one quick question so I can advise properly: when did you first notice this?',
    'I can\u2019t diagnose from a message alone, but I\u2019ll review this properly — if they seem distressed, call the clinic now at +63 2 8712 4409.',
    'I\u2019ve got the health check results. Let me review them properly and I\u2019ll share my recommendation here.',
  ],
};

// ---------------------------------------------------------------- labels

export const APPT_STATUS_LABEL: Record<ApptStatus, string> = {
  confirmed: 'Confirmed',
  requestPending: 'Request pending',
  booked: 'Booked',
  beingGroomed: 'Being groomed',
  readyForPickup: 'Ready for pickup',
  completed: 'Completed',
  cancelled: 'Cancelled',
};

export const ORDER_STATUS_LABEL: Record<OrderStatus, string> = {
  pendingPayment: 'Pending payment',
  paid: 'Paid',
  preparing: 'Preparing',
  readyForPickup: 'Ready for pickup',
  pickedUp: 'Picked up',
  cancelled: 'Cancelled',
};

export const ROLE_LABEL: Record<StaffRole, string> = {
  vet: 'Veterinarian',
  vetAssistant: 'Vet Assistant',
  groomer: 'Groomer',
};

export const URGENCY_LABEL: Record<Urgency, string> = {
  low: 'Low',
  moderate: 'Moderate',
  high: 'High',
  urgent: 'Urgent',
};

export const ROUTE_LABEL: Record<TriageRoute, string> = {
  book: 'Book a visit',
  chat: 'Chat with clinic',
  homeCare: 'Home care',
  emergency: 'Emergency — call now',
};

export const VERDICT_LABEL: Record<Verdict, string> = {
  confirmed: 'Confirmed',
  adjusted: 'Adjusted',
  dismissed: 'Dismissed',
};

const ACTIVE_APPT: ReadonlySet<ApptStatus> = new Set([
  'confirmed',
  'requestPending',
  'booked',
  'beingGroomed',
  'readyForPickup',
]);

// ---------------------------------------------------------------- helpers

/** Stable patient code, ported from Pet.petCode (Dart): CP-XXXXXX. */
export function petCode(id: string): string {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) & 0xffffff;
  return `CP-${h.toString(36).toUpperCase().padStart(6, '0')}`;
}

// Evaluated once per module load (build/server start on the server, page
// load on the client) — a stable value, so prerendering stays deterministic.
const REFERENCE_NOW = new Date();

export function ageLabel(birthDate: string, now: Date = REFERENCE_NOW): string {
  const b = new Date(birthDate);
  let y = now.getFullYear() - b.getFullYear();
  let m = now.getMonth() - b.getMonth();
  if (now.getDate() < b.getDate()) m--;
  if (m < 0) {
    y--;
    m += 12;
  }
  return y <= 0 ? `${m} mo old` : `${y} yr old`;
}

export const peso = (n: number): string => `\u20B1${n.toLocaleString('en-US')}`;

const dateFmt = new Intl.DateTimeFormat('en-PH', {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
});
const timeFmt = new Intl.DateTimeFormat('en-PH', {
  hour: 'numeric',
  minute: '2-digit',
});
export const formatDate = (iso: string): string => dateFmt.format(new Date(iso));
export const formatTime = (iso: string): string => timeFmt.format(new Date(iso));
export const formatDateTime = (iso: string): string =>
  `${formatDate(iso)}, ${formatTime(iso)}`;

const manilaTsFmt = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Manila',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
});

/**
 * Current time as an Asia/Manila wall-time ISO string (matches the seed
 * timestamp shape, e.g. '2026-10-18T12:52:14'). Call inside actions and
 * event handlers only — never in prerender paths.
 */
export function nowManilaISO(): string {
  return manilaTsFmt.format(new Date()).replace(', ', 'T');
}

// ---------------------------------------------------------------- seed



// ---------------------------------------------------------------------------
// Phase F seeds: demo accounts, team roster, audit log, announcements.
// ---------------------------------------------------------------------------

/** The demo accounts (Super Admin/Admin have no clinical staff record). */

/** Team roster: the three staff members, all active in the seed. */

/** Append-only demo activity log (newest last; getAuditLog sorts newest-first). */










// ---------------------------------------------------------------------------
// Phase J seeds: waiting room, waitlist, owners, invoices, promos, refunds.
// Verified numbers: outstanding ₱3,240 (inv10 + inv11), collected ₱24,850
// (paid only), refunds ₱850 (rf1). Cash/card/GCash split of the collected
// total: 3,650 / 9,200 / 12,000.
// ---------------------------------------------------------------------------

/** Checked-in entries on today's waiting-room board. */

/** Waitlist for fully booked days. */

/**
 * Client owners. petIds resolve to real patient records (Biscuit, Mochi);
 * the remaining pets (Coco, Luna, Pepper, Milo) have names only until a
 * later port phase adds their patient records.
 */

/** Per-visit invoices. */

/** Promo codes. Demo: copy only — no redemption backend. */

/** Refund history from cancelled orders (order refunds are admin-only). */

// ---------------------------------------------------------------- API

function must<T>(v: T | undefined, what: string): T {
  if (v === undefined) throw new Error(`Missing ${what} in seed data`);
  return v;
}

export function getPets(): Pet[] {
  return __store.pets;
}
export function getPet(id: string): Pet | undefined {
  return __store.pets.find((p) => p.id === id);
}
export function getStaff(): StaffMember[] {
  return __store.staff;
}
export function getStaffMember(id: string): StaffMember {
  return must(__store.staff.find((s) => s.id === id), `staff ${id}`);
}

// ---------------------------------------------------------------------------
// Phase F: demo session + admin-workspace getters.
// getCurrentUser() is the seam a backend replaces with a session lookup.
// ---------------------------------------------------------------------------

/** The signed-in demo account. Default seed is Admin (Joanne) so the admin surface is demoable on first load. */
export function getCurrentUser(): DemoUser {
  return __store.currentUser;
}

/** Seed-only role switcher for unit tests/dev. Never shipped as a user feature. */
export function setCurrentUserSeed(u: DemoUser): void {
  __store.currentUser = u;
}

/** Canonical DemoUser for an access role (used by the cookie session). */
export function demoUserForRole(role: AccessRole): DemoUser {
  return __store.demoUsers[role];
}

export function getTeamMembers(): TeamMember[] {
  return __store.teamMembers;
}

/**
 * Active CLINICAL team members only — the pool for inbox assignees and
 * the availability picker. Deactivated (and not-yet-joined invited)
 * members are hidden, as are the protected Super Admin/Admin rows:
 * they are oversight accounts, never assignable clinical staff.
 */
export function getActiveTeamMembers(): TeamMember[] {
  return __store.teamMembers.filter(
    (m) =>
      m.status === 'active' &&
      m.accessRole !== 'superAdmin' &&
      m.accessRole !== 'admin',
  );
}

/** Threads currently assigned to a staff member (deactivation guard). */
export function getThreadsAssignedTo(staffId: string): Thread[] {
  return __store.threads.filter((t) => t.assigneeId === staffId);
}

/** Audit log, newest first. */
export function getAuditLog(): AuditEntry[] {
  return [...__store.auditLog].sort((a, b) => b.at.localeCompare(a.at));
}

/**
 * Serializable undo descriptor for the shell "Undo last change" control:
 * the reverse server action's name + JSON args, recorded by the forward
 * mutation (lib/actions.ts recordInverse). Persisted in the store so the
 * offer survives a hard page refresh, like the per-item Bring-backs.
 */
export interface LastChangeDescriptor {
  label: string;
  action: string;
  args: unknown[];
}

/** Store slot for the descriptor; `consumed` tombstones a used/cleared
 * offer so an in-flight reverse action can't resurrect it as a redo. */
export interface LastChangeSlot {
  descriptor: LastChangeDescriptor;
  consumed: boolean;
}

/** The live last-change descriptor, or null when there is nothing to undo. */
export function getLastChange(): LastChangeDescriptor | null {
  const slot = __store.lastChange;
  return slot && !slot.consumed ? slot.descriptor : null;
}

/** Entries from the last `days` days relative to `now` (Asia/Manila). Pure. */
export function recentAuditEntries(
  log: AuditEntry[],
  now: Date,
  days = 7,
): AuditEntry[] {
  const cutoff = manilaTsFmt
    .format(new Date(now.getTime() - days * 86_400_000))
    .replace(', ', 'T');
  return log.filter((e) => e.at >= cutoff);
}

export type AuditCategory =
  | 'bookings'
  | 'triage'
  | 'orders'
  | 'team'
  | 'settings'
  | 'announcements'
  | 'other';

/** Bucket an audit entry for the activity-log filter chips. Pure. */
export function auditCategory(e: AuditEntry): AuditCategory {
  const text = `${e.action} ${e.target} ${e.detail}`.toLowerCase();
  if (text.includes('booking')) return 'bookings';
  if (text.includes('triage')) return 'triage';
  if (text.includes('order')) return 'orders';
  if (text.includes('announcement')) return 'announcements';
  if (text.includes('setting')) return 'settings';
  if (/(team|member|role|permission|invit|deactivat|reactivat)/.test(text))
    return 'team';
  return 'other';
}

export function getAnnouncements(): Announcement[] {
  return __store.announcements;
}

/** Notifications, newest first. Role scoping happens in lib/access. */
export function getNotifications(): ClinicNotification[] {
  return [...__store.notifications].sort((a, b) => b.at.localeCompare(a.at));
}
export function getServices(): Service[] {
  return __store.services;
}
export function getService(id: string): Service {
  return must(__store.services.find((s) => s.id === id), `service ${id}`);
}
export function getProduct(id: string): Product {
  return must(__store.products.find((p) => p.id === id), `product ${id}`);
}
export function getAppointments(): Appointment[] {
  return [...__store.appointments].sort((a, b) => a.start.localeCompare(b.start));
}
export function getActiveAppointments(): Appointment[] {
  return getAppointments().filter((a) => ACTIVE_APPT.has(a.status));
}
export function getAppointmentsForDay(isoDate: string): Appointment[] {
  return getAppointments().filter((a) => a.start.startsWith(isoDate));
}
export function getOrdersForPickup(): Order[] {
  return getOrders().filter((o) => o.status === 'paid' || o.status === 'preparing' || o.status === 'readyForPickup');
}
const manilaDayFmt = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Manila',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});
/** YYYY-MM-DD date in the clinic's timezone. `now` is a required param so prerender stays deterministic. */
export function todayISO(now: Date): string {
  return manilaDayFmt.format(now);
}
const URGENCY_RANK: Record<Urgency, number> = { urgent: 0, high: 1, moderate: 2, low: 3 };

/** Pure sort: unreviewed first by urgency, then reviewed newest-first. Shared by getTriageQueue and client pages. */
export function sortTriageQueue(cases: TriageCase[]): TriageCase[] {
  const open = cases
    .filter((t) => t.reviewStatus === 'new')
    .sort((a, b) => URGENCY_RANK[a.urgency] - URGENCY_RANK[b.urgency]);
  const done = cases
    .filter((t) => t.reviewStatus === 'reviewed')
    .sort((a, b) => (b.verdictAt ?? '').localeCompare(a.verdictAt ?? ''));
  return [...open, ...done];
}
export function getTriageQueue(): TriageCase[] {
  return sortTriageQueue(__store.triageQueue);
}

/** AI-vs-vet triage agreement: reviewed cases with a 'confirmed' verdict over
 * all reviewed cases. Pure — takes no args, reads the shared store. */
export interface TriageAgreement {
  /** Cases a vet has reviewed (reviewStatus 'reviewed'). */
  reviewed: number;
  /** Reviewed cases where the vet confirmed the AI verdict. */
  confirmed: number;
  /** Percentage 0–100 (rounded), 0 when nothing is reviewed yet. */
  rate: number;
}

export function getTriageAgreement(): TriageAgreement {
  const reviewed = __store.triageQueue.filter(
    (t) => t.reviewStatus === 'reviewed',
  );
  const confirmed = reviewed.filter((t) => t.verdict === 'confirmed').length;
  const rate =
    reviewed.length > 0 ? Math.round((confirmed / reviewed.length) * 100) : 0;

  return { reviewed: reviewed.length, confirmed, rate };
}

/** Weekday of a YYYY-MM-DD date part, Monday=0..Sunday=6. Pure date math
 * (no Date parsing) so it is timezone-independent. */
export function weekdayMon0(datePart: string): number {
  const [y, m, d] = datePart.split('-').map(Number);
  const t = [0, 3, 2, 5, 0, 3, 5, 1, 4, 6, 2, 4];
  const yy = m < 3 ? y - 1 : y;
  const sunday0 =
    (yy + Math.floor(yy / 4) - Math.floor(yy / 100) + Math.floor(yy / 400) + t[m - 1] + d) % 7;
  return (sunday0 + 6) % 7;
}

/** Monday (YYYY-MM-DD) of the week containing the given YYYY-MM-DD date part. */
function mondayOf(datePart: string): string {
  const [y, m, d] = datePart.split('-').map(Number);
  const ms = Date.UTC(y, m - 1, d) - weekdayMon0(datePart) * 86400000;
  return new Date(ms).toISOString().slice(0, 10);
}

export interface ForecastRow {
  serviceId: string;
  serviceName: string;
  /** Projected bookings in the next 7 days (rounded). Demo estimate. */
  expected: number;
}

/**
 * Demand forecast: expected bookings per service over the next 7 days,
 * derived from seed appointments' weekday patterns. For each service and
 * weekday, the average count per clinic-week is summed over the next 7 days
 * (starting SEED_TODAY). Labelled a demo estimate in the UI — seed data is
 * too thin for a real forecast. Pure given the store; seed-relative dates
 * only (no new Date()).
 */
export function demandForecast(): ForecastRow[] {
  const history = __store.appointments.filter((a) => a.status !== 'cancelled');
  const weeks = new Set<string>();
  for (const a of history) weeks.add(mondayOf(a.start.slice(0, 10)));
  const n = Math.max(weeks.size, 1);

  const counts = new Map<string, number[]>();
  for (const a of history) {
    let row = counts.get(a.serviceId);
    if (!row) {
      row = [0, 0, 0, 0, 0, 0, 0];
      counts.set(a.serviceId, row);
    }
    row[weekdayMon0(a.start.slice(0, 10))] += 1;
  }

  const todayIdx = weekdayMon0(SEED_TODAY);
  const rows: ForecastRow[] = [];
  for (const [serviceId, per] of counts) {
    let expected = 0;
    for (let i = 0; i < 7; i++) expected += per[(todayIdx + i) % 7] / n;
    rows.push({
      serviceId,
      serviceName: getService(serviceId).name,
      expected: Math.round(expected),
    });
  }
  return rows.sort(
    (a, b) => b.expected - a.expected || a.serviceName.localeCompare(b.serviceName),
  );
}

/** Client feedback, newest first. */
export function getFeedbacks(): Feedback[] {
  return [...__store.feedbacks].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/** Pure summary over a feedback list: total, mean rating, per-star counts. */
export function feedbackSummary(list: Feedback[]): FeedbackSummary {
  const distribution: FeedbackSummary['distribution'] = {
    1: 0,
    2: 0,
    3: 0,
    4: 0,
    5: 0,
  };
  let sum = 0;
  for (const f of list) {
    distribution[f.rating] += 1;
    sum += f.rating;
  }
  return {
    total: list.length,
    average: list.length > 0 ? Math.round((sum / list.length) * 10) / 10 : 0,
    distribution,
  };
}

/** Leave & shift-swap requests, pending first then newest decided. */
export function getLeaveRequests(): LeaveRequest[] {
  return [...__store.leaveRequests].sort((a, b) => {
    if (a.status === 'pending' && b.status !== 'pending') return -1;
    if (b.status === 'pending' && a.status !== 'pending') return 1;
    return b.startDate.localeCompare(a.startDate);
  });
}

/** Clinic branches, main first. */
export function getBranches(): Branch[] {
  return __store.branches;
}


/** CSV field escaping: quote a field when it contains a comma, double quote, or newline. */
export function csvCell(value: string | number): string {
  let s = String(value);
  // Spreadsheet formula-injection guard (hacker-checklist #11): a cell
  // starting with =, +, -, @ (or tab/CR before them) executes as a
  // formula in Excel/Sheets, so neutralize string cells with a leading
  // apostrophe. Real numbers stay numeric.
  if (typeof value === 'string' && /^[\t\r]*[=+\-@]/.test(s)) {
    s = `'${s}`;
  }
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Join CSV headers + rows into a single string (LF line endings). */
export function rowsToCsv(headers: string[], rows: (string | number)[][]): string {
  return [headers, ...rows].map((r) => r.map(csvCell).join(',')).join('\n');
}

export function getOrders(): Order[] {
  return [...__store.orders].sort((a, b) => b.placedAt.localeCompare(a.placedAt));
}
export function getThreads(): Thread[] {
  return __store.threads;
}
export function getThread(id: string): Thread | undefined {
  return __store.threads.find((t) => t.id === id);
}
export function getThreadMessages(id: string): ThreadMessage[] {
  return __store.threadMessages
    .filter((m) => m.threadId === id)
    .sort((a, b) => a.at.localeCompare(b.at));
}

// ---------------------------------------------------------------------------
// Phase J: check-in & waiting, clients, billing getters.
// ---------------------------------------------------------------------------

/** Waiting-room board, in queue-number order. */
export function getWaitingEntries(): WaitingEntry[] {
  return [...__store.waitingEntries].sort((a, b) => a.queueNumber - b.queueNumber);
}

/** The waiting entry for one appointment, if checked in. */
export function getWaitingEntryFor(appointmentId: string): WaitingEntry | undefined {
  return __store.waitingEntries.find((w) => w.appointmentId === appointmentId);
}

/** Waitlist, oldest first. */
export function getWaitlistEntries(): WaitlistEntry[] {
  return [...__store.waitlist].sort((a, b) => a.addedAt.localeCompare(b.addedAt));
}

/** All owners, alphabetical by name. */
export function getOwners(): Owner[] {
  return [...__store.owners].sort((a, b) => a.name.localeCompare(b.name));
}

export function getOwner(id: string): Owner {
  return must(__store.owners.find((o) => o.id === id), `owner ${id}`);
}

/** Invoices, unpaid/overdue first, then paid newest-first. */
export function getInvoices(): Invoice[] {
  const open = __store.invoices
    .filter((i) => i.status !== 'paid')
    .sort((a, b) => a.dueAt.localeCompare(b.dueAt));
  const paid = __store.invoices
    .filter((i) => i.status === 'paid')
    .sort((a, b) => (b.paidAt ?? '').localeCompare(a.paidAt ?? ''));
  return [...open, ...paid];
}

export function getInvoice(id: string): Invoice {
  return must(__store.invoices.find((i) => i.id === id), `invoice ${id}`);
}

export function getPromoCodes(): PromoCode[] {
  return __store.promoCodes;
}

/** Refund history, newest first. */
export function getRefunds(): Refund[] {
  return [...__store.refunds].sort((a, b) => b.at.localeCompare(a.at));
}

/** End-of-day close marker, null until Close the day runs. */
export function getDayClose(): DayClose | null {
  return __store.dayClose;
}

/** Outstanding (unpaid + overdue) total across invoices. Pure. */
export function outstandingTotal(list: Invoice[]): number {
  return list
    .filter((i) => i.status !== 'paid')
    .reduce((sum, i) => sum + i.amount, 0);
}

/** Collected total (paid invoices only). Pure. */
export function collectedTotal(list: Invoice[]): number {
  return list
    .filter((i) => i.status === 'paid')
    .reduce((sum, i) => sum + i.amount, 0);
}

/** Reconciliation split of paid invoices by payment method. Pure. */
export function paymentSplit(list: Invoice[]): Record<PaymentMethod, number> {
  const split: Record<PaymentMethod, number> = { cash: 0, card: 0, gcash: 0 };
  for (const i of list) {
    if (i.status === 'paid' && i.method) split[i.method] += i.amount;
  }
  return split;
}

const manilaHourFmt = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Asia/Manila',
  hour: 'numeric',
  hour12: false,
});
const manilaWeekdayFmt = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Asia/Manila',
  weekday: 'short',
});
/** Mirrors Clinic.isOpenNow: Mon–Sat 9:00 AM–6:00 PM Asia/Manila, closed Sundays. */
export function isClinicOpen(now: Date): boolean {
  if (manilaWeekdayFmt.format(now) === 'Sun') return false;
  const hour = parseInt(manilaHourFmt.format(now), 10);
  return hour >= 9 && hour < 18;
}
export function orderTotal(o: Order): number {
  if (typeof o.total === 'number') return o.total;
  const subtotal = o.lines.reduce((sum, l) => sum + l.qty * l.unitPrice, 0);
  return Math.max(0, subtotal - (o.discount ?? 0));
}

// ---------------------------------------------------------------------------
// Phase 2/3 extensions: availability, inventory helpers, settings.
// Seed-backed like the rest of this file; a real backend replaces the bodies.
// ---------------------------------------------------------------------------

/** 24h "HH:MM" time block, e.g. { start: '09:00', end: '18:00' }. */
export interface TimeBlock {
  start: string;
  end: string;
}
/** One weekday: day 0 = Monday … 6 = Sunday. */
export interface DayHours {
  day: number;
  enabled: boolean;
  blocks: TimeBlock[];
}
export interface StaffAvailability {
  staffId: string;
  days: DayHours[];
}

export const WEEKDAY_LABEL = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

function fullWeek(enabledDays: number[], start: string, end: string): DayHours[] {
  return WEEKDAY_LABEL.map((_, i) => ({
    day: i,
    enabled: enabledDays.includes(i),
    blocks: enabledDays.includes(i) ? [{ start, end }] : [],
  }));
}


export function getWeeklyHours(staffId: string): DayHours[] {
  const found = __store.availability.find((a) => a.staffId === staffId);
  if (!found) throw new Error(`No availability for staff ${staffId}`);
  return found.days;
}

/** One-line summary of a member's week, e.g. "Mon–Sat · 9:00 AM–6:00 PM".
 * Pure over a days array so a client screen can summarize its SAVED state
 * instead of re-reading the client-bundle store copy (which server actions
 * never mutate — see the availability screen). */
export function availabilitySummaryForDays(allDays: DayHours[]): string {
  const days = allDays.filter((d) => d.enabled);
  if (days.length === 0) return 'No availability set';
  const names = days.map((d) => WEEKDAY_LABEL[d.day]);
  const range =
    days.length === 7 ? 'Every day' : names.length <= 3 ? names.join(', ') : `${names[0]}–${names[names.length - 1]}`;
  const first = days[0].blocks[0];
  const t = (s: string) => {
    const [h, m] = s.split(':').map(Number);
    const ap = h >= 12 ? 'PM' : 'AM';
    const hh = h % 12 === 0 ? 12 : h % 12;
    return `${hh}:${String(m).padStart(2, '0')} ${ap}`;
  };
  return `${range} · ${first ? `${t(first.start)}–${t(first.end)}` : 'closed'}`;
}

/** One-line summary of a member's week, from the store (server-side use). */
export function availabilitySummary(staffId: string): string {
  return availabilitySummaryForDays(getWeeklyHours(staffId));
}

// ---------------------------------------------------------------- Phase I: per-role settings

/** Editable demo profile for one access role (Phase I). Seeded from the
 * login-chooser accounts; Super Admin/Admin profiles are not clinical rows.
 * Demo only — a backend replaces this with a real account record. */
export interface UserProfile {
  name: string;
  email: string;
  phone: string;
  /** Appearance preference synced to the account (Slice C). */
  appearance: Appearance;
}

/**
 * Per-role notification-type preferences (Phase I). Every role starts with
 * all kinds on; Settings only exposes the role's own kinds
 * (access.ts `notificationPrefKinds`), and the notification center hides
 * types switched off (access.ts `visibleNotifications`).
 */
export type NotificationPrefs = Record<
  AccessRole,
  Record<NotificationKind, boolean>
>;


function defaultNotificationPrefs(): Record<NotificationKind, boolean> {
  return {
    booking: true,
    triage: true,
    inbox: true,
    order: true,
    inventory: true,
    reminder: true,
    announcement: true,
    team: true,
  };
}


/** The acting role's editable demo profile. */
export function getUserProfile(role: AccessRole): UserProfile {
  return __store.userProfiles[role];
}

/** Per-role notification preferences (all roles; Settings reads the
 * acting role's record). */
export function getNotificationPrefs(): NotificationPrefs {
  return __store.notificationPrefs;
}

// ---------------------------------------------------------------- settings

export type Appearance = 'light' | 'dark' | 'system';

export interface ClinicSettings {
  notifications: {
    bookingRequests: boolean;
    triageAlerts: boolean;
    pickupReady: boolean;
  };
  clinic: {
    name: string;
    phone: string;
    address: string;
    hours: string;
  };
  booking: {
    slotMinutes: number;
    reminderLeadHours: number;
  };
  appearance: Appearance;
}


export function getSettings(): ClinicSettings {
  return __store.settings;
}

// ---------------------------------------------------------------------------
// Phase J: check-in & waiting, clients, billing.
//
// Seed literals are authored against SEED_ANCHOR; at store init every ISO
// date in the seed is shifted by (today − anchor) so the demo always
// describes the current clinic day instead of rotting in the past
// (2026-12-22 audit item 9). Relative spacing — ages, vaccine intervals,
// expiry windows, weekday patterns — is preserved exactly because every
// date moves by the same delta.
// ---------------------------------------------------------------------------

/** The clinic day the seed literals were authored against. */
const SEED_ANCHOR = '2026-10-18';

/** The clinic day the seed data describes: today (Asia/Manila).
 *  Module-level const: computed once per process/page-load, stable
 *  across renders (prerender-safe, same as other hoisted consts). */
export const SEED_TODAY = todayISO(new Date());

/** YYYY-MM-DD plus n days (UTC arithmetic; date-only, no TZ drift). */
export function addDaysISO(datePart: string, n: number): string {
  const [y, m, d] = datePart.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d) + n * 86400000)
    .toISOString()
    .slice(0, 10);
}

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

/** Shift every ISO date (and prose "Month YYYY") in the seed by the
 *  anchor→today delta, in place. Strings without dates are untouched. */
function shiftSeedDates(store: unknown): void {
  const [ay, am, ad] = SEED_ANCHOR.split('-').map(Number);
  const [ty, tm, td] = SEED_TODAY.split('-').map(Number);
  const delta =
    (Date.UTC(ty, tm - 1, td) - Date.UTC(ay, am - 1, ad)) / 86400000;
  if (delta === 0) return;
  const isoRe = /\d{4}-\d{2}-\d{2}/g;
  const proseRe = new RegExp(`(${MONTH_NAMES.join('|')}) (\\d{4})`, 'g');
  const shiftString = (s: string): string =>
    s
      .replace(isoRe, (m) => addDaysISO(m, delta))
      .replace(proseRe, (_m, month: string, year: string) => {
        const first = `${year}-${String(MONTH_NAMES.indexOf(month) + 1).padStart(2, '0')}-01`;
        const shifted = addDaysISO(first, delta);
        return `${MONTH_NAMES[Number(shifted.slice(5, 7)) - 1]} ${shifted.slice(0, 4)}`;
      });
  const walk = (v: unknown): void => {
    if (Array.isArray(v)) {
      for (let i = 0; i < v.length; i++) {
        if (typeof v[i] === 'string') v[i] = shiftString(v[i] as string);
        else walk(v[i]);
      }
    } else if (v !== null && typeof v === 'object') {
      const o = v as Record<string, unknown>;
      for (const k of Object.keys(o)) {
        if (typeof o[k] === 'string') o[k] = shiftString(o[k] as string);
        else walk(o[k]);
      }
    }
  };
  walk(store);
}

/** Waiting-room stage flow: Waiting → In room → Done. */
export type QueueStage = 'waiting' | 'inRoom' | 'done';

export const QUEUE_STAGE_LABEL: Record<QueueStage, string> = {
  waiting: 'Waiting',
  inRoom: 'In room',
  done: 'Done',
};

/** One checked-in appointment on the waiting-room board. */
export interface WaitingEntry {
  id: string;
  appointmentId: string;
  queueNumber: number;
  stage: QueueStage;
  /** Asia/Manila wall-time ISO. */
  checkedInAt: string;
  /** Invoice auto-created when this visit completed (Phase C), if any. */
  invoiceId?: string;
  /** Set when Done incremented the client's visitCount (Slice B). */
  visitCountedAt?: string;
}

/** Waitlist entry for a fully booked day. Demo: "notified" is recorded,
 * never sent — the page carries the demo footnote. */
export interface WaitlistEntry {
  id: string;
  petName: string;
  contact: string;
  note?: string;
  /** Asia/Manila wall-time ISO. */
  addedAt: string;
  notified: boolean;
}

/** Pet owner / client profile. */
export interface Owner {
  id: string;
  name: string;
  phone: string;
  email: string;
  address: string;
  /** Pet ids that resolve via getPet (link to patient pages). */
  petIds: string[];
  /** Pet names with no patient record yet (future port phases add them). */
  unlinkedPets: string[];
  /** Denormalized pet summaries from the API (Module 7). */
  petSummaries?: { id: string; name: string; photoUrl?: string }[];
  /** Asia/Manila wall-time ISO. */
  joinedAt: string;
  visitCount: number;
  lifetimeSpend: number;
  noShows: number;
}

/** Per-visit invoice. Status text + color in the UI, never color alone. */
export type InvoiceStatus = 'paid' | 'unpaid' | 'overdue';

export const INVOICE_STATUS_LABEL: Record<InvoiceStatus, string> = {
  paid: 'Paid',
  unpaid: 'Unpaid',
  overdue: 'Overdue',
};

export type PaymentMethod = 'cash' | 'card' | 'gcash';

export const PAYMENT_METHOD_LABEL: Record<PaymentMethod, string> = {
  cash: 'Cash',
  card: 'Card',
  gcash: 'GCash',
};

export interface Invoice {
  id: string;
  ownerId: string;
  petName: string;
  /** YYYY-MM-DD visit date. */
  visitDate: string;
  description: string;
  amount: number;
  status: InvoiceStatus;
  /** Asia/Manila wall-time ISO. */
  issuedAt: string;
  /** Asia/Manila wall-time ISO. */
  dueAt: string;
  /** Set when paid. */
  paidAt?: string;
  /** Set when paid. */
  method?: PaymentMethod;
  /** Set when marking paid added to lifetimeSpend (Slice B). */
  spendCountedAt?: string;
}

/**
 * Promo / discount code, redeemable at booking/order creation
 * (Slice C). discountValue is a percent for 'percent' or pesos for
 * 'fixed'; serviceId scopes the code to one catalog service.
 */
export interface PromoCode {
  code: string;
  label: string;
  detail: string;
  discountType?: 'percent' | 'fixed';
  discountValue?: number;
  serviceId?: string;
  oncePerPet?: boolean;
  active?: boolean;
  /** Remaining uses; absent/null = unlimited (seed-mode counter). */
  remainingUses?: number | null;
  expiresAt?: string;
}

/** Seed-mode redemption record (API mode stores PromoRedemption rows). */
export interface PromoRedemption {
  code: string;
  petId?: string;
  appointmentId?: string;
  orderId?: string;
}

/** Refund from a cancelled order (order refunds capability is admin-only). */
export interface Refund {
  id: string;
  orderId: string;
  amount: number;
  reason: string;
  /** Asia/Manila wall-time ISO. */
  at: string;
  by: string;
}

/** End-of-day close marker. Null until Close the day runs (demo: local only).
 * Lives in __store so server actions can set it. */
export interface DayClose {
  at: string;
  by: string;
}

// ---------------------------------------------------------------------------
// Phase K: reminders (K1) and recurring appointments (K2).
//
// Demo only: reminders are recorded locally and "sending" is simulated —
// the /reminders page carries the demo label.
// ---------------------------------------------------------------------------

/** Reminder types available on the /reminders composer. */
export type ReminderType = 'vaccine' | 'checkup' | 'grooming';

export const REMINDER_TYPES: readonly ReminderType[] = ['vaccine', 'checkup', 'grooming'];

export const REMINDER_TYPE_LABEL: Record<ReminderType, string> = {
  vaccine: 'Vaccination due',
  checkup: 'Checkup due',
  grooming: 'Grooming reminder',
};

/** A real (demo-recorded) reminder for a pet's owner. */
export interface Reminder {
  id: string;
  petId: string;
  type: ReminderType;
  label: string;
  /** YYYY-MM-DD due date. */
  dueAt: string;
  /** Asia/Manila wall-time ISO. */
  createdAt: string;
  status: 'pending' | 'sent';
  /** Where the reminder came from, e.g. a vaccination name. */
  source?: string;
  /** Generation dedupe key (auto:vaccination:<id> / auto:appointment:<id>). */
  dedupeKey?: string;
  /** Denormalized from the API (Module 7). */
  petName?: string;
}


/** Reminders: pending first (soonest due), then sent (newest). */
export function getReminders(): Reminder[] {
  return [...__store.reminders].sort((a, b) => {
    if (a.status !== b.status) return a.status === 'pending' ? -1 : 1;
    return a.status === 'pending'
      ? a.dueAt.localeCompare(b.dueAt)
      : b.createdAt.localeCompare(a.createdAt);
  });
}

// ---------------------------------------------------------------------------
// K2: recurring appointment rules.
// ---------------------------------------------------------------------------

export type RecurringFrequency = 'weekly' | 'biweekly';

export const RECURRING_FREQUENCY_LABEL: Record<RecurringFrequency, string> = {
  weekly: 'Weekly',
  biweekly: 'Every 2 weeks',
};

/** An appointment template that generates future occurrences. Paused rules
 * keep their settings but stop generating occurrences. */
export interface RecurringRule {
  id: string;
  label: string;
  petId: string;
  serviceId: string;
  staffId: string;
  /** 0 = Monday … 6 = Sunday (matches WEEKDAY_LABEL). */
  weekday: number;
  /** 24h 'HH:MM' clinic-local. */
  time: string;
  frequency: RecurringFrequency;
  status: 'active' | 'paused';
  /** Denormalized display fields from the API (Module 7). */
  petName?: string;
  petCode?: string;
  serviceName?: string;
  serviceRole?: StaffRole;
  staffName?: string;
}


export function getRecurringRules(): RecurringRule[] {
  return __store.recurringRules;
}

const MANILA_DAY = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Manila',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});
const MANILA_WD = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Asia/Manila',
  weekday: 'short',
});
const MANILA_WEEKDAY_INDEX: Record<string, number> = {
  Mon: 0, Tue: 1, Wed: 2, Thu: 3, Fri: 4, Sat: 5, Sun: 6,
};

/**
 * Generate upcoming occurrences for one rule from `from` (client-supplied;
 * never called in prerender paths). Returns Appointment-shaped objects
 * tagged with `recurringRuleId` so the schedule can label them. Pure.
 */
export function recurringOccurrences(
  rule: RecurringRule,
  from: Date,
  weeks = 4,
): Appointment[] {
  // Live rules carry DB ids the client seed store doesn't know — never
  // must-throw here; denormalized names on the rule are the display source.
  const svc = __store.services.find((x) => x.id === rule.serviceId);
  const out: Appointment[] = [];
  const days = weeks * 7;
  for (let k = 0; k < days; k++) {
    const d = new Date(from.getTime() + k * 86_400_000);
    if ((MANILA_WEEKDAY_INDEX[MANILA_WD.format(d)] ?? -1) !== rule.weekday) continue;
    const weekIndex = Math.floor(k / 7);
    if (rule.frequency === 'biweekly' && weekIndex % 2 === 1) continue;
    const dateIso = MANILA_DAY.format(d); // YYYY-MM-DD
    out.push({
      id: `rec-${rule.id}-${dateIso}`,
      petId: rule.petId,
      serviceId: rule.serviceId,
      staffId: rule.staffId,
      start: `${dateIso}T${rule.time}:00`,
      durationMinutes: svc?.durationMinutes ?? 30,
      status: 'booked',
      price: svc?.price ?? 0,
      sickPet: false,
      recurringRuleId: rule.id,
      petName: rule.petName,
      petCode: rule.petCode,
      serviceName: rule.serviceName ?? svc?.name,
      serviceRole: rule.serviceRole ?? svc?.role,
      staffName: rule.staffName,
    });
  }
  return out;
}

// ---------------------------------------------------------------- misc

/** Staff quick-reply templates for the inbox composer. */
export const COMPOSER_TEMPLATES: string[] = [
  'Your appointment is confirmed — see you soon!',
  'We\u2019re running about 15 minutes late — thanks for your patience.',
  'Your pet\u2019s prescription is ready for pickup.',
];

export function getProducts(): Product[] {
  return __store.products;
}

/** Whole days from a fixed seed day until a YYYY-MM-DD expiry. Pure —
 * no `new Date()`, so it is safe in prerender paths (seed-relative). */
export function daysUntilExpiry(expiry: string, today: string = SEED_TODAY): number {
  const [ey, em, ed] = expiry.split('-').map(Number);
  const [ty, tm, td] = today.split('-').map(Number);
  return Math.round(
    (Date.UTC(ey, em - 1, ed) - Date.UTC(ty, tm - 1, td)) / 86400000,
  );
}

export type ExpiryStatus = 'expired' | 'expiring' | 'ok';

export const EXPIRY_STATUS_LABEL: Record<ExpiryStatus, string> = {
  expired: 'Expired',
  expiring: 'Expiring soon',
  ok: 'OK',
};

/** Batch expiry status: expired (before SEED_TODAY), expiring soon
 * (within 30 days), otherwise OK. */
export function batchExpiryStatus(expiry: string): ExpiryStatus {
  const d = daysUntilExpiry(expiry);
  if (d < 0) return 'expired';
  if (d <= 30) return 'expiring';
  return 'ok';
}

/** Batches sorted by expiry, soonest first. */
export function getProductBatches(): ProductBatch[] {
  return [...__store.productBatches].sort((a, b) =>
    a.expiry.localeCompare(b.expiry),
  );
}

export function getSuppliers(): Supplier[] {
  return [...__store.suppliers];
}

/** Purchase orders, newest first. */
export function getPurchaseOrders(): PurchaseOrder[] {
  return [...__store.purchaseOrders].sort((a, b) =>
    b.createdAt.localeCompare(a.createdAt),
  );
}

export function getMessageTemplates(): MessageTemplate[] {
  return [...__store.messageTemplates];
}

/**
 * Reinsert a restored item into a list: replace when the id is present,
 * append when it was deleted. Used by Undo callbacks so the UI list is
 * restored without a reload.
 */
export function upsertIntoList<T extends { id: string }>(
  list: T[],
  item: T,
): T[] {
  return list.some((x) => x.id === item.id)
    ? list.map((x) => (x.id === item.id ? item : x))
    : [...list, item];
}

/**
 * Fill a template body's {{petName}} / {{ownerName}} / {{date}}
 * placeholders for a pet. Pure w.r.t. the template (does not look the
 * template up in the store), so SSR and client hydration always agree
 * even when templates were created via server actions (the client store
 * is a fresh seed copy that lacks them). {{date}} uses the fixed seed
 * day as the sample date. Replacer functions avoid `$`-pattern
 * surprises in names.
 */
export function fillTemplateBody(
  body: string,
  petId: string,
  names?: { petName?: string; ownerName?: string },
): string {
  const pet = __store.pets.find((p) => p.id === petId);
  const owner = __store.owners.find((o) => o.petIds.includes(petId));
  const petName = names?.petName ?? pet?.name ?? 'your pet';
  const ownerName = names?.ownerName ?? owner?.name ?? 'there';
  const date = formatDate(SEED_TODAY);
  return body
    .replace(/\{\{petName\}\}/g, () => petName)
    .replace(/\{\{ownerName\}\}/g, () => ownerName)
    .replace(/\{\{date\}\}/g, () => date);
}

/**
 * Look a template up by id and fill it. Server-side convenience only:
 * client components must use fillTemplateBody on the template object
 * from props/state (never re-read the client store post-mutation).
 */
export function previewTemplate(
  id: string,
  petId: string,
): string | undefined {
  const t = __store.messageTemplates.find((x) => x.id === id);
  if (!t) return undefined;
  return fillTemplateBody(t.body, petId);
}

export function getOrder(id: string): Order {
  const o = __store.orders.find((x) => x.id === id);
  if (!o) throw new Error(`Unknown order ${id}`);
  return o;
}

/** Stock at or below this is flagged low (0 is flagged out of stock). */
export const LOW_STOCK_AT = 6;

// ---------------------------------------------------------------- internal store

// Seed data, built once per process. Every seed array lives inside
// createInitialStore() so all server chunks share ONE store object via
// the globalThis guard below: Next.js/turbopack bundles this module once
// for the server-actions chunk and once for the SSR chunk, and without
// the guard each copy would hold a private store. Seed-stage only: the
// store resets on redeploy.
export function createInitialStore() {
  const pets: Pet[] = [
    {
      id: 'p1',
      name: 'Biscuit',
      species: 'dog',
      breed: 'Golden Retriever',
      sex: 'Male',
      birthDate: '2021-04-18',
      weightKg: 31.4,
      microchip: 'PH-1184-20773',
      photoUrl: '/img/pets/biscuit.jpg',
      allergies: ['Chicken'],
      allergyFlags: [
        {
          allergen: 'Chicken',
          severity: 'moderate',
          note: 'Skin irritation within 24h; chicken-free diet since March 2026.',
        },
      ],
      chronicConditions: ['Early-stage arthritis — joint supplement support'],
      visits: [
        {
          id: 'vn-p1-1',
          date: '2026-09-25',
          vet: 'Dr. Rafael Alvarez',
          subjective:
            'Owner reports occasional stiffness after long walks; appetite and energy otherwise good.',
          objective:
            'Weight 31.4 kg. Heart and lungs clear. Mild crepitus in the left elbow on flexion; no swelling.',
          assessment: 'Early-stage elbow arthritis, stable. Otherwise healthy senior adult dog.',
          plan: 'Continue glucosamine daily and weekly joint walks. Recheck in 3 months or sooner if limping worsens.',
          dischargeInstructions:
            'Keep walks under 30 minutes, use the joint supplement with breakfast, and call us if he limps for more than a day.',
          consentSigned: true,
        },
        {
          id: 'vn-p1-2',
          date: '2026-08-30',
          vet: 'Miguel Cruz',
          subjective: 'Scheduled anti-tick dose; owner says Biscuit tolerates the spot-on well.',
          objective: 'Skin clear at application site. Weight 31.3 kg.',
          assessment: 'Preventive care visit — no clinical concerns.',
          plan: 'Next dose in 4 weeks. Continue monthly year-round.',
          dischargeInstructions:
            'Keep him dry for 48 hours after the spot-on. Bathing can resume after that.',
          consentSigned: true,
        },
        {
          id: 'vn-p1-3',
          date: '2026-06-20',
          vet: 'Dr. Rafael Alvarez',
          subjective: 'Owner noticed a slight limp on the front-left paw after weekend hikes.',
          objective:
            'Left forelimb: no swelling, full range of motion, mild tenderness at the elbow. Gait slightly short on the left.',
          assessment: 'Suspected early elbow arthritis flare; rule out soft-tissue injury.',
          plan: 'Rest from hiking for 2 weeks, short leash walks, start glucosamine. Recheck if not improving.',
          dischargeInstructions:
            'No off-leash running or jumping for two weeks. Call us if the limp gets worse or he stops using the leg.',
          consentSigned: false,
        },
      ],
      vaccinations: [
        { id: 'vx-p1-1', name: 'Rabies', dateGiven: '2026-03-02', dueDate: '2027-03-02' },
        { id: 'vx-p1-2', name: 'Leptospirosis', dateGiven: '2026-05-10', dueDate: '2026-11-10' },
        { id: 'vx-p1-3', name: 'Bordetella', dateGiven: '2026-03-02', dueDate: '2026-09-02' },
      ],
      labResults: [
        {
          id: 'lb-p1-1',
          name: 'CBC blood panel',
          date: '2026-09-25',
          result: 'All values within range; red-cell count 6.1 M/μL.',
          flag: 'normal',
        },
        {
          id: 'lb-p1-2',
          name: 'Thyroid (T4)',
          date: '2026-06-20',
          result: 'Mildly elevated T4 — rechecking at the next visit.',
          flag: 'abnormal',
        },
      ],
      prescriptions: [
        {
          id: 'rx-p1-1',
          medication: 'Glucosamine 500mg',
          dosage: '1 chewable daily',
          instructions: 'Give with breakfast, ongoing.',
          date: '2026-09-25',
        },
        {
          id: 'rx-p1-2',
          medication: 'Flea & Tick Spot-On',
          dosage: '1 pipette monthly',
          instructions: 'Apply between the shoulder blades; keep dry for 48 hours.',
          date: '2026-08-30',
        },
      ],
      weightHistory: [
        { date: '2026-05-01', kg: 30.8 },
        { date: '2026-06-01', kg: 31.0 },
        { date: '2026-07-15', kg: 31.2 },
        { date: '2026-09-01', kg: 31.3 },
        { date: '2026-09-25', kg: 31.4 },
      ],
      vitals: [
        { label: 'Weight', value: '31.4', unit: 'kg', icon: 'scale' },
        { label: 'Temperature', value: '38.4', unit: '°C', icon: 'fire' },
        { label: 'Heart rate', value: '84', unit: 'bpm', icon: 'heartPulse' },
        { label: 'Weight trend', value: '+0.4', unit: 'kg', icon: 'arrowUp' },
      ],
      timeline: [
        {
          id: 't1',
          date: '2026-09-25',
          title: 'Annual health check',
          detail:
            'Weight holding steady. Heart and lungs clear. Continue current food and keep the weekly joint walk.',
          role: 'vet',
          staffName: 'Dr. Rafael Alvarez',
        },
        {
          id: 't2',
          date: '2026-09-12',
          title: 'Nail trim and paw pads checked',
          detail:
            'Paw pads healthy, nails trimmed short. No cracks or tenderness reported.',
          role: 'groomer',
          staffName: 'Ana Reyes',
        },
        {
          id: 't3',
          date: '2026-08-30',
          title: 'Anti-tick drops applied',
          detail:
            'Spot-on applied between the shoulder blades. Next dose due in 4 weeks.',
          role: 'vetAssistant',
          staffName: 'Miguel Cruz',
        },
      ],
      docs: [
        { name: 'Rabies certificate', kind: 'Certificate', date: '2026-03-02', sizeKb: 284 },
        { name: 'Vaccination record 2026', kind: 'Record', date: '2026-03-02', sizeKb: 412 },
        { name: 'Health plan summary', kind: 'PDF', date: '2026-09-25', sizeKb: 198 },
      ],
      petCode: petCode('p1'),
    },
    {
      id: 'p2',
      name: 'Mochi',
      species: 'cat',
      breed: 'British Shorthair',
      sex: 'Female',
      birthDate: '2023-01-09',
      weightKg: 4.6,
      microchip: 'PH-9920-44118',
      photoUrl: '/img/pets/mochi.jpg',
      allergies: [],
      allergyFlags: [],
      chronicConditions: [],
      visits: [
        {
          id: 'vn-p2-1',
          date: '2026-10-01',
          vet: 'Ana Reyes',
          subjective: 'Owner asked for help with light matting behind the ears.',
          objective:
            'Light matting behind both ears; skin underneath healthy, no redness or sores. Weight 4.6 kg.',
          assessment: 'Coat matting, mild. No dermatitis.',
          plan: 'Matting removed gently. Suggested weekly brushing and a grooming slot before the coat thickens.',
          dischargeInstructions:
            'Brush behind the ears twice a week. Come back if the skin looks red or the matting returns quickly.',
          consentSigned: true,
        },
        {
          id: 'vn-p2-2',
          date: '2026-07-19',
          vet: 'Dr. Rafael Alvarez',
          subjective: 'Scheduled triose booster; owner says Mochi is eating and playing normally.',
          objective: 'Weight 4.6 kg. Temperature 38.8 °C. No injection-site reaction.',
          assessment: 'Healthy adult cat. Booster given.',
          plan: 'Next booster due July 2027. Continue routine preventive care.',
          dischargeInstructions:
            'Watch the injection spot for swelling for 48 hours. Normal energy otherwise.',
          consentSigned: true,
        },
      ],
      vaccinations: [
        { id: 'vx-p2-1', name: 'Feline Triose', dateGiven: '2026-07-19', dueDate: '2027-07-19' },
        { id: 'vx-p2-2', name: 'Rabies', dateGiven: '2025-02-01', dueDate: '2026-02-01' },
      ],
      labResults: [
        {
          id: 'lb-p2-1',
          name: 'FIV/FeLV screen',
          date: '2024-05-03',
          result: 'Negative for both FIV and FeLV.',
          flag: 'normal',
        },
      ],
      prescriptions: [
        {
          id: 'rx-p2-1',
          medication: 'Revolution parasite prevention',
          dosage: '1 tube monthly',
          instructions: 'Apply to the skin at the base of the neck.',
          date: '2026-07-19',
        },
      ],
      weightHistory: [
        { date: '2026-04-01', kg: 4.7 },
        { date: '2026-06-01', kg: 4.7 },
        { date: '2026-08-01', kg: 4.6 },
        { date: '2026-10-01', kg: 4.6 },
      ],
      vitals: [
        { label: 'Weight', value: '4.6', unit: 'kg', icon: 'scale' },
        { label: 'Temperature', value: '38.8', unit: '°C', icon: 'fire' },
        { label: 'Heart rate', value: '172', unit: 'bpm', icon: 'heartPulse' },
        { label: 'Weight trend', value: '-0.1', unit: 'kg', icon: 'arrowUp' },
      ],
      timeline: [
        {
          id: 't4',
          date: '2026-10-01',
          title: 'Fur matting removed',
          detail:
            'Light matting behind the ears. Suggested weekly brushing and a grooming slot before coat thickens.',
          role: 'groomer',
          staffName: 'Ana Reyes',
        },
        {
          id: 't5',
          date: '2026-07-19',
          title: 'Vaccination booster',
          detail: 'Triose vaccine given. Next booster due July 2027.',
          role: 'vet',
          staffName: 'Dr. Rafael Alvarez',
        },
      ],
      docs: [
        { name: 'Vaccination record 2026', kind: 'Record', date: '2026-07-19', sizeKb: 336 },
        { name: 'Spay record', kind: 'Certificate', date: '2024-05-03', sizeKb: 210 },
      ],
      petCode: petCode('p2'),
    },
    // ------------------------------------------------------------------
    // Phase L: content completion. p3–p6 mirror the preview's 6-pet set;
    // o3–o6 each claim their pet via petIds (moved out of unlinkedPets).
    // ------------------------------------------------------------------
    {
      id: 'p3',
      name: 'Coco',
      species: 'dog',
      breed: 'French Bulldog',
      sex: 'Female',
      birthDate: '2022-06-14',
      weightKg: 11.2,
      microchip: 'PH-3355-90217',
      photoUrl: '/img/pets/coco.jpg',
      allergies: ['Beef'],
      allergyFlags: [
        {
          allergen: 'Beef',
          severity: 'mild',
          note: 'Occasional ear scratching after beef treats; beef-free diet recommended.',
        },
      ],
      chronicConditions: [],
      visits: [
        {
          id: 'vn-p3-1',
          date: '2026-09-10',
          vet: 'Dr. Rafael Alvarez',
          subjective: 'Owner reports itchy ears after treats over the weekend; appetite and energy normal.',
          objective: 'Weight 11.2 kg. Mild redness in both ear canals, no discharge or odour.',
          assessment: 'Mild otitis externa, likely food-related. No infection signs.',
          plan: 'Ear cleaning twice weekly for a month; switch to a beef-free diet and recheck in 4 weeks.',
          dischargeInstructions:
            'Clean the ears gently twice a week and keep her off beef treats. Call us if the scratching gets worse.',
          consentSigned: true,
        },
        {
          id: 'vn-p3-2',
          date: '2026-04-22',
          vet: 'Dr. Rafael Alvarez',
          subjective: 'Annual checkup; owner says Coco snores loudly but breathes fine on walks.',
          objective: 'Weight 11.0 kg. Heart and lungs clear. Nares slightly stenotic, typical for the breed.',
          assessment: 'Healthy adult French Bulldog. Mild brachycephalic traits, no intervention needed.',
          plan: 'Continue routine preventive care. Keep walks short in hot weather.',
          dischargeInstructions:
            'Avoid midday heat and keep her at a healthy weight — it helps her breathing most.',
          consentSigned: true,
        },
      ],
      vaccinations: [
        { id: 'vx-p3-1', name: 'Rabies', dateGiven: '2026-02-10', dueDate: '2027-02-10' },
        { id: 'vx-p3-2', name: 'DHPP', dateGiven: '2026-02-10', dueDate: '2027-02-10' },
        { id: 'vx-p3-3', name: 'Bordetella', dateGiven: '2026-08-05', dueDate: '2027-02-05' },
      ],
      labResults: [
        {
          id: 'lb-p3-1',
          name: 'Ear cytology',
          date: '2026-09-10',
          result: 'No bacteria or yeast overgrowth; consistent with allergy, not infection.',
          flag: 'normal',
        },
      ],
      prescriptions: [
        {
          id: 'rx-p3-1',
          medication: 'Ear cleaning solution',
          dosage: 'Twice weekly',
          instructions: 'Fill the ear canal, massage the base, let her shake, then wipe clean.',
          date: '2026-09-10',
        },
      ],
      weightHistory: [
        { date: '2026-04-01', kg: 10.9 },
        { date: '2026-06-01', kg: 11.0 },
        { date: '2026-09-10', kg: 11.2 },
      ],
      vitals: [
        { label: 'Weight', value: '11.2', unit: 'kg', icon: 'scale' },
        { label: 'Temperature', value: '38.6', unit: '°C', icon: 'fire' },
        { label: 'Heart rate', value: '96', unit: 'bpm', icon: 'heartPulse' },
        { label: 'Weight trend', value: '+0.2', unit: 'kg', icon: 'arrowUp' },
      ],
      timeline: [
        {
          id: 't-p3-1',
          date: '2026-09-10',
          title: 'Itchy ears examined',
          detail: 'Mild redness, no infection. Ear cleaning routine started; beef-free diet recommended.',
          role: 'vet',
          staffName: 'Dr. Rafael Alvarez',
        },
        {
          id: 't-p3-2',
          date: '2026-04-22',
          title: 'Annual health check',
          detail: 'Healthy adult. Keep walks short in heat; weight steady.',
          role: 'vet',
          staffName: 'Dr. Rafael Alvarez',
        },
      ],
      docs: [
        { name: 'Vaccination record 2026', kind: 'Record', date: '2026-02-10', sizeKb: 298 },
        { name: 'Ear cytology report', kind: 'Report', date: '2026-09-10', sizeKb: 176 },
      ],
      petCode: petCode('p3'),
    },
    {
      id: 'p4',
      name: 'Luna',
      species: 'cat',
      breed: 'Siamese',
      sex: 'Female',
      birthDate: '2021-11-30',
      weightKg: 3.8,
      microchip: 'PH-7712-33490',
      photoUrl: '/img/pets/luna.jpg',
      allergies: [],
      allergyFlags: [],
      chronicConditions: [],
      visits: [
        {
          id: 'vn-p4-1',
          date: '2026-10-02',
          vet: 'Dr. Rafael Alvarez',
          subjective: 'Owner noticed bad breath and some drooling while eating dry food.',
          objective: 'Weight 3.8 kg. Moderate tartar on upper molars; gums mildly inflamed, no loose teeth.',
          assessment: 'Grade 2 dental disease. Otherwise healthy adult cat.',
          plan: 'Dental cleaning booked for next month. Start dental water additive and switch to dental kibble.',
          dischargeInstructions:
            'Use the water additive daily and watch her eating — call us if she paws at her mouth or drops food.',
          consentSigned: true,
        },
        {
          id: 'vn-p4-2',
          date: '2026-05-18',
          vet: 'Miguel Cruz',
          subjective: 'Scheduled triose booster; owner says Luna is playful and eating well.',
          objective: 'Weight 3.7 kg. Temperature 38.7 °C. No injection-site reaction.',
          assessment: 'Healthy adult cat. Booster given.',
          plan: 'Next booster due May 2027.',
          dischargeInstructions: 'Watch the injection spot for swelling for 48 hours.',
          consentSigned: true,
        },
      ],
      vaccinations: [
        { id: 'vx-p4-1', name: 'Feline Triose', dateGiven: '2026-05-18', dueDate: '2027-05-18' },
        { id: 'vx-p4-2', name: 'Rabies', dateGiven: '2025-12-01', dueDate: '2026-12-01' },
      ],
      labResults: [
        {
          id: 'lb-p4-1',
          name: 'Dental X-ray',
          date: '2026-10-02',
          result: 'No root resorption or abscess; cleaning recommended within 6 weeks.',
          flag: 'normal',
        },
      ],
      prescriptions: [
        {
          id: 'rx-p4-1',
          medication: 'Dental water additive',
          dosage: 'Daily in drinking water',
          instructions: 'Add the measured dose to fresh water each morning.',
          date: '2026-10-02',
        },
      ],
      weightHistory: [
        { date: '2026-03-01', kg: 3.6 },
        { date: '2026-05-18', kg: 3.7 },
        { date: '2026-10-02', kg: 3.8 },
      ],
      vitals: [
        { label: 'Weight', value: '3.8', unit: 'kg', icon: 'scale' },
        { label: 'Temperature', value: '38.9', unit: '°C', icon: 'fire' },
        { label: 'Heart rate', value: '168', unit: 'bpm', icon: 'heartPulse' },
        { label: 'Weight trend', value: '+0.1', unit: 'kg', icon: 'arrowUp' },
      ],
      timeline: [
        {
          id: 't-p4-1',
          date: '2026-10-02',
          title: 'Dental check',
          detail: 'Grade 2 dental disease; cleaning booked. Water additive started.',
          role: 'vet',
          staffName: 'Dr. Rafael Alvarez',
        },
        {
          id: 't-p4-2',
          date: '2026-05-18',
          title: 'Vaccination booster',
          detail: 'Triose booster given. Next due May 2027.',
          role: 'vetAssistant',
          staffName: 'Miguel Cruz',
        },
      ],
      docs: [
        { name: 'Vaccination record 2026', kind: 'Record', date: '2026-05-18', sizeKb: 312 },
        { name: 'Dental X-ray report', kind: 'Report', date: '2026-10-02', sizeKb: 244 },
      ],
      petCode: petCode('p4'),
    },
    {
      id: 'p5',
      name: 'Pepper',
      species: 'dog',
      breed: 'Beagle',
      sex: 'Male',
      birthDate: '2020-03-08',
      weightKg: 13.6,
      microchip: 'PH-5501-77823',
      photoUrl: '/img/pets/pepper.jpg',
      allergies: [],
      allergyFlags: [],
      chronicConditions: ['Mild hip stiffness — joint supplement support'],
      visits: [
        {
          id: 'vn-p5-1',
          date: '2026-09-14',
          vet: 'Dr. Rafael Alvarez',
          subjective: 'Owner reports stiffness getting up in the mornings; improves after a short walk.',
          objective: 'Weight 13.6 kg. Mild resistance on hip extension; gait normal once warmed up.',
          assessment: 'Early hip stiffness, age-related. Otherwise healthy senior beagle.',
          plan: 'Start joint supplement chews daily; keep weight steady; recheck in 3 months.',
          dischargeInstructions:
            'Give the joint chews with dinner and keep his walks regular — movement helps more than rest.',
          consentSigned: true,
        },
        {
          id: 'vn-p5-2',
          date: '2026-06-01',
          vet: 'Miguel Cruz',
          subjective: 'Annual exam; owner says Pepper follows every scent on walks as usual.',
          objective: 'Weight 13.4 kg. Coat glossy, teeth clean, heart and lungs clear.',
          assessment: 'Healthy adult dog.',
          plan: 'Routine preventive care. Watch the weight — beagles gain easily.',
          dischargeInstructions: 'Measure his food and go easy on table scraps.',
          consentSigned: true,
        },
      ],
      vaccinations: [
        { id: 'vx-p5-1', name: 'Rabies', dateGiven: '2026-03-15', dueDate: '2027-03-15' },
        { id: 'vx-p5-2', name: 'Leptospirosis', dateGiven: '2026-03-15', dueDate: '2027-03-15' },
      ],
      labResults: [
        {
          id: 'lb-p5-1',
          name: 'CBC blood panel',
          date: '2026-09-14',
          result: 'All values within range.',
          flag: 'normal',
        },
      ],
      prescriptions: [
        {
          id: 'rx-p5-1',
          medication: 'Glucosamine joint chews',
          dosage: '1 chew daily',
          instructions: 'Give with dinner, ongoing.',
          date: '2026-09-14',
        },
      ],
      weightHistory: [
        { date: '2026-03-01', kg: 13.2 },
        { date: '2026-06-01', kg: 13.4 },
        { date: '2026-09-14', kg: 13.6 },
      ],
      vitals: [
        { label: 'Weight', value: '13.6', unit: 'kg', icon: 'scale' },
        { label: 'Temperature', value: '38.5', unit: '°C', icon: 'fire' },
        { label: 'Heart rate', value: '92', unit: 'bpm', icon: 'heartPulse' },
        { label: 'Weight trend', value: '+0.2', unit: 'kg', icon: 'arrowUp' },
      ],
      timeline: [
        {
          id: 't-p5-1',
          date: '2026-09-14',
          title: 'Hip stiffness examined',
          detail: 'Early age-related stiffness; joint chews started.',
          role: 'vet',
          staffName: 'Dr. Rafael Alvarez',
        },
        {
          id: 't-p5-2',
          date: '2026-06-01',
          title: 'Annual health check',
          detail: 'Healthy adult. Watch the weight — beagles gain easily.',
          role: 'vetAssistant',
          staffName: 'Miguel Cruz',
        },
      ],
      docs: [
        { name: 'Vaccination record 2026', kind: 'Record', date: '2026-03-15', sizeKb: 305 },
        { name: 'Health plan summary', kind: 'PDF', date: '2026-09-14', sizeKb: 188 },
      ],
      petCode: petCode('p5'),
    },
    {
      id: 'p6',
      name: 'Milo',
      species: 'cat',
      breed: 'Domestic Shorthair (tabby)',
      sex: 'Male',
      birthDate: '2026-02-20',
      weightKg: 2.9,
      microchip: 'PH-8823-11945',
      photoUrl: '/img/pets/milo.jpg',
      allergies: [],
      allergyFlags: [],
      chronicConditions: [],
      visits: [
        {
          id: 'vn-p6-1',
          date: '2026-10-05',
          vet: 'Dr. Rafael Alvarez',
          subjective: 'Kitten wellness visit; owner says Milo eats enthusiastically and plays constantly.',
          objective: 'Weight 2.9 kg. Bright, alert, hydrated. Coat clean, no parasites seen.',
          assessment: 'Healthy growing kitten. Rabies booster given.',
          plan: 'Neuter consult at 6 months. Continue kitten food until 12 months.',
          dischargeInstructions:
            'Keep him indoors until the vaccines settle in, and bring him back if his appetite drops.',
          consentSigned: true,
        },
        {
          id: 'vn-p6-2',
          date: '2026-08-12',
          vet: 'Miguel Cruz',
          subjective: 'Second kitten vaccination; owner reports normal energy and litter habits.',
          objective: 'Weight 2.3 kg. Temperature 38.8 °C. No injection-site reaction.',
          assessment: 'Healthy kitten. Triose given.',
          plan: 'Final kitten booster and rabies in October.',
          dischargeInstructions: 'Watch the injection spot for swelling for 48 hours.',
          consentSigned: true,
        },
      ],
      vaccinations: [
        { id: 'vx-p6-1', name: 'Feline Triose', dateGiven: '2026-08-12', dueDate: '2027-08-12' },
        { id: 'vx-p6-2', name: 'Rabies', dateGiven: '2026-10-05', dueDate: '2027-10-05' },
      ],
      labResults: [
        {
          id: 'lb-p6-1',
          name: 'FIV/FeLV screen',
          date: '2026-08-12',
          result: 'Negative for both FIV and FeLV.',
          flag: 'normal',
        },
      ],
      prescriptions: [],
      weightHistory: [
        { date: '2026-06-01', kg: 1.8 },
        { date: '2026-08-12', kg: 2.3 },
        { date: '2026-10-05', kg: 2.9 },
      ],
      vitals: [
        { label: 'Weight', value: '2.9', unit: 'kg', icon: 'scale' },
        { label: 'Temperature', value: '38.8', unit: '°C', icon: 'fire' },
        { label: 'Heart rate', value: '184', unit: 'bpm', icon: 'heartPulse' },
        { label: 'Weight trend', value: '+0.6', unit: 'kg', icon: 'arrowUp' },
      ],
      timeline: [
        {
          id: 't-p6-1',
          date: '2026-10-05',
          title: 'Kitten wellness visit',
          detail: 'Healthy and growing fast. Rabies booster given; neuter consult at 6 months.',
          role: 'vet',
          staffName: 'Dr. Rafael Alvarez',
        },
        {
          id: 't-p6-2',
          date: '2026-08-12',
          title: 'Second kitten vaccination',
          detail: 'Triose given. Final booster due in October.',
          role: 'vetAssistant',
          staffName: 'Miguel Cruz',
        },
      ],
      docs: [
        { name: 'Vaccination record 2026', kind: 'Record', date: '2026-10-05', sizeKb: 264 },
        { name: 'Kitten care plan', kind: 'PDF', date: '2026-10-05', sizeKb: 192 },
      ],
      petCode: petCode('p6'),
    },
  ];

  const staff: StaffMember[] = [
    {
      id: 's1',
      name: 'Dr. Rafael Alvarez',
      role: 'vet',
      initials: 'RA',
      photoUrl: '/img/users/rafael-alvarez.jpg',
      focus: 'Internal medicine, dermatology',
      years: 14,
      bio: 'Veterinarian with 14 years in internal medicine and dermatology. Calm, thorough, and straight with you — he explains what he sees, what it could mean, and what to do next.',
      contact: '+63 917 555 0142',
    },
    {
      id: 's2',
      name: 'Miguel Cruz',
      role: 'vetAssistant',
      initials: 'MC',
      photoUrl: '/img/users/miguel-cruz.jpg',
      focus: 'Vaccinations, microchipping, client care',
      years: 6,
      bio: 'Vet assistant who runs this inbox. Vaccinations, microchipping, scheduling — and he loops in Dr. Alvarez or Ana the moment a question needs them.',
      contact: '+63 917 555 0143',
    },
    {
      id: 's3',
      name: 'Ana Reyes',
      role: 'groomer',
      initials: 'AR',
      photoUrl: '/img/users/ana-reyes.jpg',
      focus: 'Breed-standard cuts, desensitising',
      years: 9,
      bio: 'Groomer specialising in breed-standard cuts and gentle desensitising for nervous pets. Baths, cuts, nails, ears — done patiently, at your pet\u2019s pace.',
      contact: '+63 917 555 0144',
    },
  ];

  const demoUsers: Record<AccessRole, DemoUser> = {
    // Seed-only Super Admin: no photo (initials tile), no clinical staffId.
    superAdmin: { role: 'superAdmin', staffId: null, name: 'Super Admin' },
    admin: { role: 'admin', staffId: null, name: 'Joanne', photoUrl: '/img/users/joanne.jpg' },
    vet: { role: 'vet', staffId: 's1', name: 'Dr. Rafael Alvarez', photoUrl: '/img/users/rafael-alvarez.jpg' },
    staffGroomer: { role: 'staffGroomer', staffId: 's2', name: 'Miguel Cruz', photoUrl: '/img/users/miguel-cruz.jpg' },
  };

  const teamMembers: TeamMember[] = [
    ...staff.map((m) => ({
      ...m,
      accessRole: (m.id === 's1' ? 'vet' : 'staffGroomer') as AccessRole,
      status: 'active' as const,
      loginEmail:
        m.id === 's1'
          ? 'rafael.alvarez@carepaws.test'
          : m.id === 's2'
            ? 'miguel.cruz@carepaws.test'
            : 'ana.reyes@carepaws.test',
    })),
    // Protected oversight rows (seed parity with the live roster, which
    // includes both). Clinical `role` is a placeholder only — accessRole
    // is authoritative and the UI never labels these rows by it. They are
    // excluded from getActiveTeamMembers() (assignees/availability).
    {
      id: 'seed-admin',
      name: 'Joanne',
      role: 'vetAssistant',
      accessRole: 'admin',
      initials: 'J',
      photoUrl: '/img/users/joanne.jpg',
      focus: 'Clinic admin',
      years: 0,
      bio: '',
      contact: 'joanne@carepaws.test',
      status: 'active',
      loginEmail: 'joanne@carepaws.test',
    },
    {
      id: 'seed-super-admin',
      name: 'Super Admin',
      role: 'vetAssistant',
      accessRole: 'superAdmin',
      initials: 'SA',
      focus: 'Super Admin',
      years: 0,
      bio: '',
      contact: 'superadmin@carepaws.test',
      status: 'active',
      loginEmail: 'superadmin@carepaws.test',
    },
  ];

  const auditLog: AuditEntry[] = [
    { id: 'au01', at: '2026-10-16T09:04:00', actor: 'Joanne', action: 'Signed in', target: 'Admin workspace', detail: 'Signed in as Admin.' },
    { id: 'au02', at: '2026-10-16T09:20:00', actor: 'Miguel Cruz', action: 'Confirmed booking', target: 'Biscuit · Vet Consultation', detail: 'Request ap-conf-1 confirmed.' },
    { id: 'au03', at: '2026-10-16T10:02:00', actor: 'Dr. Rafael Alvarez', action: 'Reviewed triage', target: 'tc3 · Mild itching', detail: 'Verdict: confirmed, home care.' },
    { id: 'au04', at: '2026-10-16T11:15:00', actor: 'Ana Reyes', action: 'Advanced order', target: 'o1 · PC-4820', detail: 'paid → preparing.' },
    { id: 'au05', at: '2026-10-16T13:40:00', actor: 'Joanne', action: 'Sent announcement', target: 'an3 · Flu-season reminder', detail: 'Sent to all app users.' },
    { id: 'au06', at: '2026-10-16T14:55:00', actor: 'Miguel Cruz', action: 'Replied to thread', target: 'Clinic team', detail: 'Quick reply sent.' },
    { id: 'au07', at: '2026-10-16T16:10:00', actor: 'Dr. Rafael Alvarez', action: 'Overrode urgency', target: 'tc2 · Reduced appetite', detail: 'moderate → high. Eating less than usual for two days.' },
    { id: 'au08', at: '2026-10-17T08:30:00', actor: 'Joanne', action: 'Saved announcement draft', target: 'an1 · Holiday hours', detail: 'Draft created.' },
    { id: 'au09', at: '2026-10-17T09:12:00', actor: 'Miguel Cruz', action: 'Rescheduled booking', target: 'ap-req-3 · Bath & Brush', detail: 'Moved to 2026-10-18 14:00.' },
    { id: 'au10', at: '2026-10-17T10:25:00', actor: 'Ana Reyes', action: 'Completed grooming', target: 'a4 · Nail Trim & Ears', detail: 'Mochi — nails and ears done.' },
    { id: 'au11', at: '2026-10-17T11:03:00', actor: 'Joanne', action: 'Updated clinic profile', target: 'Settings', detail: 'Phone number updated.' },
    { id: 'au12', at: '2026-10-17T13:22:00', actor: 'Dr. Rafael Alvarez', action: 'Signed off product', target: 'Flea & Tick Spot-On', detail: 'Restricted product released.' },
    { id: 'au13', at: '2026-10-17T15:47:00', actor: 'Miguel Cruz', action: 'Declined booking', target: 'ap-req-2 · Vet Consultation', detail: 'Duplicate request — owner rebooked by phone.' },
    { id: 'au14', at: '2026-10-17T16:30:00', actor: 'Joanne', action: 'Scheduled announcement', target: 'an2 · Grooming slots open', detail: 'Scheduled for 2026-10-19 08:00.' },
    { id: 'au15', at: '2026-10-18T08:15:00', actor: 'Miguel Cruz', action: 'Checked availability', target: 'Ana Reyes', detail: 'Viewed weekly hours.' },
    { id: 'au16', at: '2026-10-18T09:00:00', actor: 'Dr. Rafael Alvarez', action: 'Reviewed triage', target: 'tr-1 · Vomiting', detail: 'Verdict: confirmed, emergency route.' },
    { id: 'au17', at: '2026-10-18T09:35:00', actor: 'Ana Reyes', action: 'Advanced order', target: 'o2 · PC-9102', detail: 'paid → preparing.' },
    { id: 'au18', at: '2026-10-18T10:20:00', actor: 'Joanne', action: 'Updated booking prefs', target: 'Settings', detail: 'Reminder lead time 24h.' },
    { id: 'au19', at: '2026-10-18T11:05:00', actor: 'Miguel Cruz', action: 'Assigned thread', target: 'Clinic team', detail: 'Assigned to Ana Reyes.' },
    { id: 'au20', at: '2026-10-18T11:40:00', actor: 'Joanne', action: 'Viewed audit log', target: 'Admin workspace', detail: 'Opened activity log.' },
  ];

  const announcements: Announcement[] = [
    {
      id: 'an1',
      title: 'Holiday hours for next week',
      body: 'The clinic will close early at 3:00 PM on Friday for the long weekend. Grooming slots that day move to Thursday — reply here and we will rebook you.',
      audience: 'all', channel: 'in-app',
      status: 'draft',
      createdAt: '2026-10-17T08:30:00',
    },
    {
      id: 'an2',
      title: 'New grooming slots open',
      body: 'Ana has opened extra grooming slots for next week, including Saturday morning. Book from the app — they go fast.',
      audience: 'app-users', channel: 'in-app',
      status: 'scheduled',
      createdAt: '2026-10-17T16:30:00',
      scheduledFor: '2026-10-19T08:00:00',
    },
    {
      id: 'an3',
      title: 'Flu-season reminder',
      body: 'Flu season is here — keep vaccinations up to date, especially for senior pets and puppies. Ask us about boosters at your next visit.',
      audience: 'all', channel: 'in-app',
      status: 'sent',
      createdAt: '2026-10-16T13:40:00',
      sentAt: '2026-10-16T13:40:00',
      audienceCount: 1284,
    },
  ];

  // Phase H: seeded notification center (~10 items across the role-scoped
  // kinds). `read` mixes read/unread so the bell count is meaningful.
  const notifications: ClinicNotification[] = [
    {
      id: 'n1',
      kind: 'booking',
      title: 'Booking request needs a decision',
      body: 'Biscuit — Vet Consultation, tomorrow 9:30 AM. The owner noted limping on the front-left paw.',
      at: '2026-10-18T09:12:00',
      read: false,
      href: '/bookings',
    },
    {
      id: 'n2',
      kind: 'triage',
      title: 'Urgent triage case awaiting review',
      body: 'Biscuit — limping on the front-left paw since yesterday, high urgency.',
      at: '2026-10-18T09:40:00',
      read: false,
      href: '/triage',
      urgent: true,
    },
    {
      id: 'n3',
      kind: 'triage',
      title: 'Triage case awaiting review',
      body: 'Mochi — eating less than usual for two days, moderate urgency.',
      at: '2026-10-18T08:05:00',
      read: false,
      href: '/triage',
    },
    {
      id: 'n4',
      kind: 'inbox',
      title: 'New message from Luna\u2019s owner',
      body: '“Do you have grooming slots open next Saturday?”',
      at: '2026-10-18T10:02:00',
      read: false,
      href: '/inbox',
    },
    {
      id: 'n5',
      kind: 'order',
      title: 'Order PC-9102 paid, needs preparation',
      body: 'Grass-fed Lamb & Oat Adult Dog Food × 1 — paid, waiting to be prepared.',
      at: '2026-10-17T16:20:00',
      read: true,
      href: '/orders',
    },
    {
      id: 'n6',
      kind: 'inventory',
      title: 'Low stock: Flea & Tick Spot-On',
      body: '9 units left — running low for a restricted product.',
      at: '2026-10-17T15:44:00',
      read: false,
      href: '/inventory',
    },
    {
      id: 'n7',
      kind: 'reminder',
      title: 'Vaccination reminder due',
      body: 'Mochi\u2019s booster is due this week — the owner hasn\u2019t booked yet.',
      at: '2026-10-17T09:00:00',
      read: false,
      href: '/reminders',
      reminderScope: 'clinical',
    },
    {
      id: 'n8',
      kind: 'reminder',
      title: 'Grooming reminder due',
      body: 'Luna is due for her Full Groom follow-up — send the reminder template.',
      at: '2026-10-17T09:30:00',
      read: true,
      href: '/reminders',
      reminderScope: 'grooming',
    },
    {
      id: 'n9',
      kind: 'announcement',
      title: 'Announcement sent: Flu-season reminder',
      body: 'Sent to 1,284 app users on Oct 16.',
      at: '2026-10-16T13:40:00',
      read: true,
      href: '/announcements',
    },
    {
      id: 'n10',
      kind: 'team',
      title: 'Invite pending: new groomer',
      body: 'The invite sent on Oct 15 hasn\u2019t been accepted yet.',
      at: '2026-10-18T08:00:00',
      read: false,
      href: '/admin/team',
    },
  ];

  const services: Service[] = [  { id: 'sv1', name: 'Vet Consultation', durationMinutes: 30, price: 850, role: 'vet', active: true, sortOrder: 1 },
    { id: 'sv2', name: 'Vaccination', durationMinutes: 20, price: 700, role: 'vetAssistant', active: true, sortOrder: 2 },
    { id: 'sv3', name: 'Health Checkup', durationMinutes: 30, price: 650, role: 'vet', active: true, sortOrder: 3 },
    { id: 'sv4', name: 'Full Grooming', durationMinutes: 120, price: 1450, role: 'groomer', active: true, sortOrder: 4 },
    { id: 'sv5', name: 'Bath & Brush', durationMinutes: 60, price: 750, role: 'groomer', active: true, sortOrder: 5 },
    { id: 'sv6', name: 'Nail Trim & Ears', durationMinutes: 20, price: 350, role: 'groomer', active: true, sortOrder: 6 },
    { id: 'sv7', name: 'Microchipping', durationMinutes: 15, price: 1200, role: 'vetAssistant', active: true, sortOrder: 7 },
  ];

  const appointments: Appointment[] = [
    { id: 'a1', petId: 'p1', serviceId: 'sv1', staffId: 's1', start: '2026-10-16T10:00:00', durationMinutes: 30, status: 'confirmed', price: 850, sickPet: false },
    { id: 'a2', petId: 'p2', serviceId: 'sv4', staffId: 's3', start: '2026-10-19T09:00:00', durationMinutes: 120, status: 'booked', price: 1450, sickPet: false },
    { id: 'a3', petId: 'p1', serviceId: 'sv5', staffId: 's3', start: '2026-10-12T11:00:00', durationMinutes: 60, status: 'completed', price: 750, sickPet: false },
    { id: 'a4', petId: 'p2', serviceId: 'sv6', staffId: 's3', start: '2026-09-27T15:30:00', durationMinutes: 20, status: 'completed', price: 350, sickPet: false },
    { id: 'a5', petId: 'p1', serviceId: 'sv2', staffId: 's2', start: '2026-09-03T09:00:00', durationMinutes: 20, status: 'completed', price: 700, sickPet: false },
    // Booking queue: sick-pet vet consults awaiting staff confirmation (see book_flow.dart).
    { id: 'ap-req-1', petId: 'p1', serviceId: 'sv1', staffId: 's1', start: '2026-10-17T09:30:00', durationMinutes: 30, status: 'requestPending', price: 850, sickPet: true, triageSummary: 'Limping on the front-left paw since yesterday morning; no swelling seen.' },
    { id: 'ap-req-2', petId: 'p2', serviceId: 'sv1', staffId: 's1', start: '2026-10-17T11:00:00', durationMinutes: 30, status: 'requestPending', price: 850, sickPet: true, triageSummary: 'Not eating for two days, still drinking water.' },
    { id: 'ap-conf-1', petId: 'p1', serviceId: 'sv3', staffId: 's1', start: '2026-10-18T10:00:00', durationMinutes: 30, status: 'confirmed', price: 650, sickPet: false },
    { id: 'ap-req-3', petId: 'p2', serviceId: 'sv5', staffId: 's3', start: '2026-10-18T14:00:00', durationMinutes: 60, status: 'requestPending', price: 750, sickPet: false },
    // Phase J: one more confirmed arrival today so the check-in flow is demoable on first load.
    { id: 'ap-conf-2', petId: 'p2', serviceId: 'sv2', staffId: 's2', start: '2026-10-18T16:00:00', durationMinutes: 20, status: 'confirmed', price: 700, sickPet: false },
  ];

  // Phase L: 14 products across 8 categories (was 8 products, 5 loose
  // "need" labels). pr1/pr3/pr6 stock (18/24/9) is pinned — phase-k2 tests
  // depend on it.
  const products: Product[] = [
    { id: 'pr1', name: 'Grass-fed Lamb & Oat Adult Dog Food', price: 1240, stock: 18, restricted: false, need: 'Food', category: 'food' },
    { id: 'pr2', name: 'Salmon & Sweet Potato Kitten Food', price: 285, stock: 40, restricted: false, need: 'Food', category: 'food' },
    { id: 'pr3', name: 'Freeze-dried Chicken Treats', price: 320, stock: 24, restricted: false, need: 'Food', category: 'food' },
    { id: 'pr4', name: 'Oatmeal & Honey Pet Shampoo', price: 390, stock: 0, restricted: false, need: 'Grooming', category: 'shampoo & grooming' },
    { id: 'pr5', name: 'Claw & Whisker Grooming Clippers', price: 2190, stock: 6, restricted: false, need: 'Grooming', category: 'shampoo & grooming' },
    { id: 'pr6', name: 'Flea & Tick Spot-On (3 doses)', price: 1150, stock: 9, restricted: true, need: 'Medicine', category: 'flea & tick' },
    { id: 'pr7', name: 'Rope Knot Chew Toy', price: 295, stock: 31, restricted: false, need: 'Toys', category: 'toys' },
    { id: 'pr8', name: 'Reflective Walking Harness', price: 760, stock: 12, restricted: false, need: 'Accessories', category: 'toys' },
    { id: 'pr9', name: 'Canine Rabies Vaccine (single dose)', price: 850, stock: 15, restricted: true, need: 'Medicine', category: 'vaccines' },
    { id: 'pr10', name: 'Glucosamine Joint Chews (60 ct)', price: 640, stock: 22, restricted: false, need: 'Medicine', category: 'vitamins & supplements' },
    { id: 'pr11', name: 'Gentle Ear & Eye Cleansing Drops', price: 420, stock: 11, restricted: false, need: 'Medicine', category: 'ear & eye care' },
    { id: 'pr12', name: 'Mint Dental Chew Sticks (7-pack)', price: 380, stock: 27, restricted: false, need: 'Grooming', category: 'dental' },
    { id: 'pr13', name: 'Flea & Tick Collar (Large)', price: 980, stock: 14, restricted: false, need: 'Medicine', category: 'flea & tick' },
    { id: 'pr14', name: 'Calming Oatmeal Shampoo Bar', price: 290, stock: 19, restricted: false, need: 'Grooming', category: 'shampoo & grooming' },
  ];

  // Phase K3: batch expiry watch. Relative to SEED_TODAY (2026-10-18):
  // one expired batch, two expiring within 30 days, the rest OK.
  const productBatches: ProductBatch[] = [
    { id: 'b1', productId: 'pr2', batchCode: 'SF-2407', expiry: '2026-10-05', qty: 6 },
    { id: 'b2', productId: 'pr6', batchCode: 'FT-2410', expiry: '2026-10-30', qty: 9 },
    { id: 'b3', productId: 'pr2', batchCode: 'SF-2411', expiry: '2026-11-10', qty: 20 },
    { id: 'b4', productId: 'pr4', batchCode: 'OS-2408', expiry: '2026-12-31', qty: 0 },
    { id: 'b5', productId: 'pr1', batchCode: 'LB-2409', expiry: '2027-03-15', qty: 18 },
    { id: 'b6', productId: 'pr3', batchCode: 'CT-2501', expiry: '2027-06-30', qty: 24 },
    { id: 'b7', productId: 'pr8', batchCode: 'RH-2502', expiry: '2028-01-31', qty: 12 },
  ];

  // Phase K3: suppliers. productIds link back to the products seed above.
  const suppliers: Supplier[] = [
    { id: 'sp1', name: 'Manila Pet Supply Co.', contact: 'Rosa Lim', phone: '+63 917 555 0142', email: 'orders@mpetsupply.ph', productIds: ['pr1', 'pr2', 'pr3'], active: true },
    { id: 'sp2', name: 'GroomPro Distributors', contact: 'Daniel Ong', phone: '+63 918 555 0293', email: 'sales@groompro.ph', productIds: ['pr4', 'pr5'], active: true },
    { id: 'sp3', name: 'VetCare Pharma', contact: 'Dr. Liza Chua', phone: '+63 919 555 0377', email: 'supply@vetcarepharma.ph', productIds: ['pr6'], active: true },
    { id: 'sp4', name: 'Pawsome Goods Trading', contact: 'Marco Tan', phone: '+63 917 555 0461', email: 'hello@pawsomegoods.ph', productIds: ['pr7', 'pr8'], active: true },
  ];

  // Phase K3: purchase orders. po2 is sent (mark-received demo target),
  // po3 is a historical received order.
  const purchaseOrders: PurchaseOrder[] = [
    {
      id: 'po1',
      supplierId: 'sp1',
      lines: [
        { productId: 'pr1', qty: 10, unitPrice: 1120 },
        { productId: 'pr3', qty: 12, unitPrice: 290 },
      ],
      status: 'draft',
      createdAt: '2026-10-16T10:00:00',
    },
    {
      id: 'po2',
      supplierId: 'sp3',
      lines: [{ productId: 'pr6', qty: 10, unitPrice: 1040 }],
      status: 'sent',
      createdAt: '2026-10-12T14:30:00',
    },
    {
      id: 'po3',
      supplierId: 'sp2',
      lines: [{ productId: 'pr4', qty: 20, unitPrice: 350 }],
      status: 'received',
      createdAt: '2026-10-08T09:00:00',
    },
  ];

  // Phase K4: message templates (SMS/push). {{date}} is the appointment /
  // due date the template is about — previewed against the seed day.
  const messageTemplates: MessageTemplate[] = [
    {
      id: 'mt1',
      name: 'Appointment reminder',
      channel: 'Both',
      category: 'Appointments',
      body: 'Hi {{ownerName}}! Just a friendly reminder: {{petName}}\u2019s appointment is on {{date}}. Reply YES to confirm.',
    },
    {
      id: 'mt2',
      name: 'Vaccination due',
      channel: 'Both',
      category: 'Health',
      body: 'Hi {{ownerName}}! {{petName}} is due for a vaccination on {{date}}. Reply here and we\u2019ll find a slot for you.',
    },
    {
      id: 'mt3',
      name: 'Order ready',
      channel: 'Push',
      category: 'Orders',
      body: 'Hi {{ownerName}}! {{petName}}\u2019s order is ready for pickup. Show your pickup code at the counter.',
    },
    {
      id: 'mt4',
      name: 'Grooming reminder',
      channel: 'SMS',
      category: 'Grooming',
      body: 'Hi {{ownerName}}! It\u2019s been a while \u2014 {{petName}} is due for a grooming session. Shall we book one in?',
    },
    {
      id: 'mt5',
      name: 'We miss you',
      channel: 'Both',
      category: 'Re-engagement',
      body: 'Hi {{ownerName}}! We haven\u2019t seen {{petName}} since {{date}}. Book a checkup and we\u2019ll look after them.',
    },
  ];

  const orders: Order[] = [
    {
      id: 'o1',
      placedAt: '2026-10-06T14:12:00',
      lines: [
        { productId: 'pr3', qty: 2, unitPrice: 320 },
        { productId: 'pr2', qty: 3, unitPrice: 285 },
      ],
      status: 'paid',
      pickupCode: 'PC-4820',
      method: 'GCash',
    },
    {
      id: 'o2',
      placedAt: '2026-10-14T10:05:00',
      lines: [{ productId: 'pr1', qty: 1, unitPrice: 1240 }],
      status: 'paid',
      pickupCode: 'PC-9102',
      method: 'GCash',
    },
  ];

  // Demo triage queue. The app creates triage results live (no stored seed),
  // so these follow the HealthCheckResult shape for the review queue.
  const triageQueue: TriageCase[] = [
    {
      id: 'tc1',
      petId: 'p1',
      summary: 'Limping on the front-left paw since yesterday morning; no swelling seen.',
      urgency: 'high',
      recommendation: 'Book a visit at the clinic — a vet should take a look.',
      route: 'book',
      createdAt: '2026-10-13T08:12:00',
      reviewStatus: 'new',
    },
    {
      id: 'tc2',
      petId: 'p2',
      summary: 'Eating less than usual for two days; still drinking water and using the litter box.',
      urgency: 'moderate',
      recommendation: 'Chat with the clinic team — they can advise on the next step.',
      route: 'chat',
      createdAt: '2026-10-12T19:40:00',
      reviewStatus: 'new',
    },
    {
      id: 'tc3',
      petId: 'p1',
      summary: 'Mild itching behind the ears; no redness or discharge observed.',
      urgency: 'low',
      recommendation: 'Care for them at home for now — keep an eye on the warning signs.',
      route: 'homeCare',
      createdAt: '2026-10-11T15:05:00',
      reviewStatus: 'new',
    },
    {
      id: 'tr-1',
      petId: 'p2',
      summary: 'Vomiting twice this morning; still drinking water, no blood seen.',
      urgency: 'urgent',
      recommendation: 'Urgent — see a vet now. Call the clinic.',
      route: 'emergency',
      createdAt: '2026-10-14T07:45:00',
      reviewStatus: 'new',
    },
    // Demo reviewed history (K5 analytics). These keep reviewStatus
    // 'reviewed' so the triage queue (which shows only 'new') is
    // unaffected. Counts: 8 reviewed, 6 confirmed, 2 adjusted = 75%.
    {
      id: 'tc-r1',
      petId: 'p1',
      summary: 'Recurring ear scratching, worse at night; no discharge.',
      urgency: 'moderate',
      recommendation: 'Book a visit — a vet should check the ears.',
      route: 'book',
      createdAt: '2026-09-02T09:10:00',
      reviewStatus: 'reviewed',
      verdict: 'confirmed',
      verdictBy: 's1',
      verdictAt: '2026-09-02T14:00:00',
    },
    {
      id: 'tc-r2',
      petId: 'p2',
      summary: 'Sneezing fits after playtime; appetite normal.',
      urgency: 'low',
      recommendation: 'Care for them at home for now — watch for worsening.',
      route: 'homeCare',
      createdAt: '2026-09-08T16:20:00',
      reviewStatus: 'reviewed',
      verdict: 'confirmed',
      verdictBy: 's1',
      verdictAt: '2026-09-09T09:30:00',
    },
    {
      id: 'tc-r3',
      petId: 'p1',
      summary: 'Lethargic after a long walk; recovered within an hour.',
      urgency: 'moderate',
      recommendation: 'Chat with the clinic team — they can advise on the next step.',
      route: 'chat',
      createdAt: '2026-09-15T18:40:00',
      reviewStatus: 'reviewed',
      verdict: 'adjusted',
      verdictBy: 's1',
      verdictAt: '2026-09-16T10:15:00',
      verdictNote: 'Bumped to a booked visit — senior dog, better safe.',
    },
    {
      id: 'tc-r4',
      petId: 'p2',
      summary: 'Loose stool once this morning; otherwise bright and eating.',
      urgency: 'low',
      recommendation: 'Care for them at home for now — watch for worsening.',
      route: 'homeCare',
      createdAt: '2026-09-21T08:05:00',
      reviewStatus: 'reviewed',
      verdict: 'confirmed',
      verdictBy: 's1',
      verdictAt: '2026-09-21T12:45:00',
    },
    {
      id: 'tc-r5',
      petId: 'p1',
      summary: 'Drinking noticeably more water over the past week.',
      urgency: 'moderate',
      recommendation: 'Book a visit at the clinic — a vet should take a look.',
      route: 'book',
      createdAt: '2026-09-29T11:30:00',
      reviewStatus: 'reviewed',
      verdict: 'confirmed',
      verdictBy: 's1',
      verdictAt: '2026-09-29T15:20:00',
    },
    {
      id: 'tc-r6',
      petId: 'p2',
      summary: 'Red eye, mild tearing; no pawing at the face.',
      urgency: 'high',
      recommendation: 'Urgent — see a vet now. Call the clinic.',
      route: 'emergency',
      createdAt: '2026-10-05T07:55:00',
      reviewStatus: 'reviewed',
      verdict: 'adjusted',
      verdictBy: 's1',
      verdictAt: '2026-10-05T08:30:00',
      verdictNote: 'Downgraded to book-a-visit — photos showed mild conjunctivitis only.',
    },
    {
      id: 'tc-r7',
      petId: 'p1',
      summary: 'Skipped breakfast two days in a row; dinner eaten normally.',
      urgency: 'moderate',
      recommendation: 'Chat with the clinic team — they can advise on the next step.',
      route: 'chat',
      createdAt: '2026-10-08T10:25:00',
      reviewStatus: 'reviewed',
      verdict: 'confirmed',
      verdictBy: 's1',
      verdictAt: '2026-10-08T13:10:00',
    },
    {
      id: 'tc-r8',
      petId: 'p2',
      summary: 'Hairball episodes more frequent than usual this month.',
      urgency: 'low',
      recommendation: 'Care for them at home for now — watch for worsening.',
      route: 'homeCare',
      createdAt: '2026-10-10T19:15:00',
      reviewStatus: 'reviewed',
      verdict: 'confirmed',
      verdictBy: 's1',
      verdictAt: '2026-10-11T09:00:00',
    },
  ];

  const threadMessages: ThreadMessage[] = [
    {
      id: 'm1',
      threadId: 'th_clinic',
      author: 'vetAssistant',
      kind: 'text',
      text: 'Hi, quick question — Mochi has her grooming slot on Tuesday at 9:00 AM. Is the intake note about the matting behind her ears still current?',
      at: '2026-10-13T08:14:00',
      sentByMe: true,
    },
    {
      id: 'm2',
      threadId: 'th_clinic',
      author: 'ai',
      kind: 'triageHandoff',
      petId: 'p1',
      text: 'Health check for Biscuit (Golden Retriever): limping on the front-left paw since yesterday morning. Needs a visit.',
      at: '2026-10-13T08:20:00',
      sentByMe: false,
    },
    {
      id: 'm3',
      threadId: 'th_clinic',
      author: 'vetAssistant',
      kind: 'text',
      text: 'Got Biscuit\u2019s health check — I\u2019ll review the chart and reply here with a recommendation.',
      at: '2026-10-13T08:31:00',
      sentByMe: false,
    },
    {
      id: 'm4',
      threadId: 'th_clinic',
      author: 'vetAssistant',
      kind: 'text',
      text: 'Thanks! Also — do you have the oatmeal shampoo back in stock yet?',
      at: '2026-10-13T09:02:00',
      sentByMe: true,
    },
    {
      id: 'm5',
      threadId: 'th_ai',
      author: 'ai',
      kind: 'text',
      text: 'Hi! Ask me anything about everyday pet care — feeding, grooming, vaccines.',
      at: '2026-10-12T20:05:00',
      sentByMe: false,
    },
  ];

  const threads: Thread[] = [
    {
      id: 'th_clinic',
      title: 'Clinic team',
      subtitle: 'Miguel, Ana and Dr. Alvarez',
      badge: 'Usually replies in ~10 min',
      unread: true,
      lastMessage: {
        id: 'm4',
        threadId: 'th_clinic',
        author: 'vetAssistant',
        kind: 'text',
        text: 'Thanks! Also — do you have the oatmeal shampoo back in stock yet?',
        at: '2026-10-13T09:02:00',
        sentByMe: true,
      },
    },
    {
      id: 'th_ai',
      title: 'CarePaws AI',
      subtitle: 'Always available · pet-care questions',
      badge: 'AI',
      unread: false,
      lastMessage: {
        id: 'm5',
        threadId: 'th_ai',
        author: 'ai',
        kind: 'text',
        text: 'Hi! Ask me anything about everyday pet care — feeding, grooming, vaccines.',
        at: '2026-10-12T20:05:00',
        sentByMe: false,
      },
    },
  ];

  const waitingEntries: WaitingEntry[] = [
    {
      id: 'we1',
      appointmentId: 'ap-conf-1',
      queueNumber: 1,
      stage: 'inRoom',
      checkedInAt: '2026-10-18T09:58:00',
    },
  ];

  const waitlist: WaitlistEntry[] = [
    {
      id: 'wl1',
      petName: 'Luna',
      contact: '+63 917 555 0322',
      note: 'Saturday morning grooming slot',
      addedAt: '2026-10-17T11:20:00',
      notified: false,
    },
    {
      id: 'wl2',
      petName: 'Biscuit',
      contact: '+63 917 555 0201',
      note: 'Vet consult — fully booked Friday',
      addedAt: '2026-10-18T08:05:00',
      notified: true,
    },
  ];

  const owners: Owner[] = [
    {
      id: 'o1',
      name: 'Maria Santos',
      phone: '+63 917 555 0201',
      email: 'maria.santos@test.com',
      address: '24 Annapolis St, Greenhills',
      petIds: ['p1'],
      unlinkedPets: [],
      joinedAt: '2024-02-11T10:00:00',
      visitCount: 12,
      lifetimeSpend: 9840,
      noShows: 1,
    },
    {
      id: 'o2',
      name: 'Diego Ramos',
      phone: '+63 917 555 0211',
      email: 'diego.ramos@test.com',
      address: '8 Missouri St, Greenhills',
      petIds: ['p2'],
      unlinkedPets: [],
      joinedAt: '2024-06-03T10:00:00',
      visitCount: 8,
      lifetimeSpend: 7120,
      noShows: 0,
    },
    {
      id: 'o3',
      name: 'Priya Nair',
      phone: '+63 917 555 0312',
      email: 'priya.nair@test.com',
      address: '150 Wilson St, Greenhills',
      petIds: ['p3'],
      unlinkedPets: [],
      joinedAt: '2024-09-19T10:00:00',
      visitCount: 5,
      lifetimeSpend: 5420,
      noShows: 2,
    },
    {
      id: 'o4',
      name: 'Kevin Tan',
      phone: '+63 917 555 0322',
      email: 'kevin.tan@test.com',
      address: '61 Connecticut St, Greenhills',
      petIds: ['p4'],
      unlinkedPets: [],
      joinedAt: '2024-11-02T10:00:00',
      visitCount: 6,
      lifetimeSpend: 4980,
      noShows: 0,
    },
    {
      id: 'o5',
      name: 'Rosa Lim',
      phone: '+63 917 555 0333',
      email: 'rosa.lim@test.com',
      address: '7 Eisenhower St, Greenhills',
      petIds: ['p5'],
      unlinkedPets: [],
      joinedAt: '2025-01-25T10:00:00',
      visitCount: 4,
      lifetimeSpend: 12150,
      noShows: 1,
    },
    {
      id: 'o6',
      name: 'Omar Villanueva',
      phone: '+63 917 555 0344',
      email: 'omar.villanueva@test.com',
      address: '33 Club Filipino Ave, Greenhills',
      petIds: ['p6'],
      unlinkedPets: [],
      joinedAt: '2025-05-14T10:00:00',
      visitCount: 3,
      lifetimeSpend: 6890,
      noShows: 0,
    },
  ];

  const invoices: Invoice[] = [
    { id: 'inv1', ownerId: 'o1', petName: 'Biscuit', visitDate: '2026-10-16', description: 'Health checkup', amount: 650, status: 'paid', issuedAt: '2026-10-16T10:00:00', dueAt: '2026-10-23T00:00:00', paidAt: '2026-10-16T10:35:00', method: 'cash' },
    { id: 'inv2', ownerId: 'o2', petName: 'Mochi', visitDate: '2026-10-14', description: 'Full grooming', amount: 1450, status: 'paid', issuedAt: '2026-10-14T09:00:00', dueAt: '2026-10-21T00:00:00', paidAt: '2026-10-14T11:20:00', method: 'gcash' },
    { id: 'inv3', ownerId: 'o3', petName: 'Coco', visitDate: '2026-10-11', description: 'Dental cleaning', amount: 3800, status: 'paid', issuedAt: '2026-10-11T09:00:00', dueAt: '2026-10-18T00:00:00', paidAt: '2026-10-11T13:05:00', method: 'card' },
    { id: 'inv4', ownerId: 'o4', petName: 'Luna', visitDate: '2026-10-10', description: 'Vaccination + checkup', amount: 1550, status: 'paid', issuedAt: '2026-10-10T09:00:00', dueAt: '2026-10-17T00:00:00', paidAt: '2026-10-10T10:12:00', method: 'gcash' },
    { id: 'inv5', ownerId: 'o5', petName: 'Pepper', visitDate: '2026-10-09', description: 'Surgery deposit', amount: 9000, status: 'paid', issuedAt: '2026-10-09T08:00:00', dueAt: '2026-10-16T00:00:00', paidAt: '2026-10-09T08:44:00', method: 'gcash' },
    { id: 'inv6', ownerId: 'o6', petName: 'Milo', visitDate: '2026-10-07', description: 'Kitten care package', amount: 5400, status: 'paid', issuedAt: '2026-10-07T10:00:00', dueAt: '2026-10-14T00:00:00', paidAt: '2026-10-07T11:31:00', method: 'card' },
    { id: 'inv7', ownerId: 'o1', petName: 'Biscuit', visitDate: '2026-09-27', description: 'Nail trim', amount: 350, status: 'paid', issuedAt: '2026-09-27T15:30:00', dueAt: '2026-10-04T00:00:00', paidAt: '2026-09-27T16:02:00', method: 'cash' },
    { id: 'inv8', ownerId: 'o2', petName: 'Mochi', visitDate: '2026-09-20', description: 'Ear care', amount: 650, status: 'paid', issuedAt: '2026-09-20T09:00:00', dueAt: '2026-09-27T00:00:00', paidAt: '2026-09-20T09:48:00', method: 'cash' },
    { id: 'inv9', ownerId: 'o1', petName: 'Biscuit', visitDate: '2026-09-12', description: 'Joint consult', amount: 2000, status: 'paid', issuedAt: '2026-09-12T10:00:00', dueAt: '2026-09-19T00:00:00', paidAt: '2026-09-12T10:29:00', method: 'cash' },
    { id: 'inv10', ownerId: 'o4', petName: 'Luna', visitDate: '2026-10-15', description: 'Full grooming', amount: 1450, status: 'overdue', issuedAt: '2026-10-15T09:00:00', dueAt: '2026-10-17T00:00:00' },
    { id: 'inv11', ownerId: 'o6', petName: 'Milo', visitDate: '2026-10-18', description: 'Vaccination booster', amount: 1790, status: 'unpaid', issuedAt: '2026-10-18T13:30:00', dueAt: '2026-10-25T00:00:00' },
  ];

  const promoCodes: PromoCode[] = [
    { code: 'PAWELCOME10', label: '10% off your first visit', detail: 'New clients only. One use per pet.', discountType: 'percent', discountValue: 10, oncePerPet: true, active: true },
    { code: 'GROOM15', label: '15% off Full Grooming', detail: 'Any breed, every Tuesday.', discountType: 'percent', discountValue: 15, serviceId: 'sv4', active: true },
    { code: 'VETFREE', label: 'Free vet consult', detail: 'With any paid vaccination.', discountType: 'percent', discountValue: 100, serviceId: 'sv1', active: true },
  ];

  const promoRedemptions: PromoRedemption[] = [];

  const refunds: Refund[] = [
    {
      id: 'rf1',
      orderId: 'o1',
      amount: 850,
      reason: 'Damaged bag returned — Grass-fed Lamb & Oat Dog Food',
      at: '2026-10-17T15:20:00',
      by: 'Joanne',
    },
  ];

  const availability: StaffAvailability[] = [
    { staffId: 's1', days: fullWeek([0, 1, 2, 3, 4, 5], '09:00', '18:00') },
    { staffId: 's2', days: fullWeek([0, 1, 2, 3, 4, 5], '09:00', '18:00') },
    { staffId: 's3', days: fullWeek([1, 2, 3, 4, 5], '09:00', '17:00') },
  ];

  const userProfiles: Record<AccessRole, UserProfile> = {
    superAdmin: {
      name: 'Super Admin',
      email: 'superadmin@carepaws.test',
      phone: '',
      appearance: 'system',
    },
    admin: {
      name: 'Joanne',
      email: 'joanne@carepaws.test',
      phone: '+63 917 555 0101',
      appearance: 'system',
    },
    vet: {
      name: 'Dr. Rafael Alvarez',
      email: 'rafael.alvarez@carepaws.test',
      phone: '+63 917 555 0142',
      appearance: 'system',
    },
    staffGroomer: {
      name: 'Miguel Cruz',
      email: 'miguel.cruz@carepaws.test',
      phone: '+63 917 555 0143',
      appearance: 'system',
    },
  };

  const notificationPrefs: NotificationPrefs = {
    superAdmin: defaultNotificationPrefs(),
    admin: defaultNotificationPrefs(),
    vet: defaultNotificationPrefs(),
    staffGroomer: defaultNotificationPrefs(),
  };

  const settings: ClinicSettings = {
    notifications: { bookingRequests: true, triageAlerts: true, pickupReady: true },
    clinic: {
      name: 'CarePaws Veterinary Clinic',
      phone: '+63 2 8712 4409',
      address: 'Unit 12, Greenhills Shopping Centre, Shaw Blvd',
      hours: 'Mon–Sat, 9:00 AM – 6:00 PM',
    },
    booking: { slotMinutes: 30, reminderLeadHours: 24 },
    appearance: 'system',
  };

  const reminders: Reminder[] = [
    {
      id: 'r1',
      petId: 'p2',
      type: 'vaccine',
      label: 'Rabies booster due',
      dueAt: '2026-02-01',
      createdAt: '2026-10-17T09:00:00',
      status: 'pending',
      source: 'Rabies',
    },
    {
      id: 'r2',
      petId: 'p1',
      type: 'checkup',
      label: 'Joint checkup follow-up',
      dueAt: '2026-10-28',
      createdAt: '2026-10-16T10:00:00',
      status: 'pending',
      source: 'Visit note · 2026-09-25',
    },
  ];

  const recurringRules: RecurringRule[] = [
    {
      id: 'rr1',
      label: 'Weekly joint check',
      petId: 'p1',
      serviceId: 'sv3',
      staffId: 's1',
      weekday: 2,
      time: '14:00',
      frequency: 'weekly',
      status: 'active',
    },
    {
      id: 'rr2',
      label: 'Grooming every two weeks',
      petId: 'p2',
      serviceId: 'sv4',
      staffId: 's3',
      weekday: 5,
      time: '10:00',
      frequency: 'biweekly',
      status: 'active',
    },
    {
      id: 'rr3',
      label: 'Weekly nail trim',
      petId: 'p1',
      serviceId: 'sv6',
      staffId: 's3',
      weekday: 4,
      time: '16:00',
      frequency: 'weekly',
      status: 'paused',
    },
  ];

  // Phase K5/K6: feedback, leave & shift-swap requests, branches.
  // createdAt dates are seed-relative (on or before SEED_TODAY).
  const feedbacks: Feedback[] = [
    {
      id: 'fb1',
      ownerId: 'o1',
      petName: 'Biscuit',
      rating: 5,
      comment: 'Dr. Alvarez was thorough and explained everything before doing it. Biscuit barely noticed the shots.',
      createdAt: '2026-10-16T12:10:00',
      serviceId: 'sv1',
    },
    {
      id: 'fb2',
      ownerId: 'o2',
      petName: 'Mochi',
      rating: 4,
      comment: 'Grooming came out great. Just a slightly longer wait than the booked slot.',
      createdAt: '2026-10-14T13:30:00',
      serviceId: 'sv4',
    },
    {
      id: 'fb3',
      ownerId: 'o3',
      petName: 'Coco',
      rating: 5,
      comment: 'The dental cleaning reminder came right on time and pickup was smooth.',
      createdAt: '2026-10-11T14:05:00',
      serviceId: 'sv3',
    },
    {
      id: 'fb4',
      ownerId: 'o4',
      petName: 'Luna',
      rating: 3,
      comment: 'Vaccination was fine, but the booking reminder arrived after our visit.',
      createdAt: '2026-10-10T11:20:00',
      serviceId: 'sv2',
    },
    {
      id: 'fb5',
      ownerId: 'o5',
      petName: 'Pepper',
      rating: 5,
      comment: 'The surgery team called after the operation to check on Pepper. Meant a lot.',
      createdAt: '2026-10-09T16:45:00',
    },
    {
      id: 'fb6',
      ownerId: 'o6',
      petName: 'Milo',
      rating: 4,
      comment: 'Kitten care package was good value. The weight chart printout was a nice touch.',
      createdAt: '2026-10-07T12:15:00',
    },
    {
      id: 'fb7',
      ownerId: 'o2',
      petName: 'Mochi',
      rating: 2,
      comment: 'The ear care felt rushed — the follow-up notes were never sent.',
      createdAt: '2026-09-20T10:30:00',
      serviceId: 'sv6',
    },
  ];

  const leaveRequests: LeaveRequest[] = [
    {
      id: 'lr1',
      memberId: 's3',
      memberName: 'Ana Reyes',
      kind: 'leave',
      startDate: '2026-11-02',
      endDate: '2026-11-04',
      reason: 'Family trip to Baguio — flights already booked.',
      status: 'pending',
    },
    {
      id: 'lr2',
      memberId: 's2',
      memberName: 'Miguel Cruz',
      kind: 'shiftSwap',
      startDate: '2026-10-21',
      endDate: '2026-10-21',
      reason: 'Swap Wednesday evening shift with Ana (she agreed).',
      status: 'pending',
    },
    {
      id: 'lr3',
      memberId: 's3',
      memberName: 'Ana Reyes',
      kind: 'leave',
      startDate: '2026-09-28',
      endDate: '2026-09-29',
      reason: 'Dental appointment and recovery.',
      status: 'approved',
      decidedBy: 'Joanne',
      decidedAt: '2026-09-20T09:00:00',
    },
    {
      id: 'lr4',
      memberId: 's2',
      memberName: 'Miguel Cruz',
      kind: 'leave',
      startDate: '2026-10-05',
      endDate: '2026-10-06',
      reason: 'Car maintenance appointment.',
      status: 'declined',
      decidedBy: 'Joanne',
      decidedAt: '2026-09-30T11:30:00',
    },
  ];

  const branches: Branch[] = [
    {
      id: 'br-main',
      name: 'CarePaws Greenhills (Main)',
      address: '148 Ortigas Ave, Greenhills, San Juan City',
      phone: '+63 2 8724 0101',
      hours: 'Mon–Sat 9:00 AM–7:00 PM · Sun 10:00 AM–4:00 PM',
    },
    {
      id: 'br-bgc',
      name: 'CarePaws BGC Satellite',
      address: 'Unit 3F, High Street South Corporate Plaza, BGC, Taguig City',
      phone: '+63 2 8845 0202',
      hours: 'Tue–Sat 10:00 AM–6:00 PM',
    },
  ];

  const store = {
    appointments,
    pets,
    staff,
    services,
    triageQueue,
    threads,
    threadMessages,
    products,
    orders,
    availability,
    settings,
    teamMembers,
    auditLog,
    announcements,
    notifications,
    /** Admin-set permission overrides (roles editor). Empty = base matrix. */
    permissionOverrides: {} as PermissionOverrides,
    /** Phase I: per-role notification preferences (Settings). */
    notificationPrefs,
    /** Phase I: per-role editable demo profiles (Settings). */
    userProfiles,
    // ------------------------------------------------------------ Phase J
    waitingEntries,
    waitlist,
    owners,
    invoices,
    promoCodes,
    promoRedemptions,
    refunds,
    /** End-of-day close marker (null until Close the day). Demo: local only. */
    dayClose: null as DayClose | null,
    // ------------------------------------------------------------ Phase K
    /** Demo reminders (K1): recorded locally, sending simulated. */
    reminders,
    /** Recurring appointment rules (K2). */
    recurringRules,
    /** Phase K3: batch expiry watch. */
    productBatches,
    /** Phase K3: suppliers. */
    suppliers,
    /** Phase K3: purchase orders. */
    purchaseOrders,
    /** Phase K4: message templates (SMS/push, demo-labeled). */
    messageTemplates,
    /** Phase K5: client feedback with star ratings. Ratings: 5,4,5,3,5,4,2. */
    feedbacks,
    /** Phase K6: leave & shift-swap requests (admin-approved). */
    leaveRequests,
    /** Phase K6: clinic branches. */
    branches,
    /** Demo session. Replaced wholesale by setCurrentUserSeed; a backend replaces getCurrentUser(). */
    currentUser: demoUsers.admin,
    /** The demo accounts, keyed by access role. */
    demoUsers,
    /** Shell "Undo last change" descriptor (see LastChangeDescriptor). */
    lastChange: null as LastChangeSlot | null,
  };
  // Re-anchor every seed date to today (see SEED_ANCHOR above).
  shiftSeedDates(store);
  return store;
}

/** The shared seed-store object type. */
export type Store = ReturnType<typeof createInitialStore>;

declare global {
  var __carepawsStore: Store | undefined;
  var __carepawsSeedVersion: number | undefined;
}

/** Bump whenever seed data changes so the next server start reseeds. */
export const SEED_VERSION = 6;

if (
  globalThis.__carepawsStore === undefined ||
  globalThis.__carepawsSeedVersion !== SEED_VERSION
) {
  globalThis.__carepawsStore = createInitialStore();
  globalThis.__carepawsSeedVersion = SEED_VERSION;
}

// The single shared store for this process. Server actions (lib/actions.ts)
// and page SSR both read/write this object; the globalThis guard above
// keeps the server-actions chunk and the SSR chunk on one copy. The
// browser bundle gets its own per-page-load copy - client pages apply
// the server actions' return values for their own mutations, and
// cross-page reads go through per-request server components.
export const __store = globalThis.__carepawsStore;

// Aliases for the two seeds that were historically exported directly.
// Same reference as the shared store, so every importer sees mutations.
export const availability: StaffAvailability[] = __store.availability;
export const settings: ClinicSettings = __store.settings;
