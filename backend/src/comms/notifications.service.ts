import {
  BadRequestException, ForbiddenException, Injectable, Logger,
  NotFoundException,
} from '@nestjs/common';
import type {
  AccessRole, ClinicNotification, NotificationKind, Prisma,
  ReminderScope,
} from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import type { AuthenticatedUser } from '../auth/authenticated-user';
import { PrismaService } from '../prisma/prisma.service';

export const NOTIFICATION_KINDS = [
  'booking', 'triage', 'inbox', 'order',
  'inventory', 'reminder', 'announcement', 'team',
] as const;
export type NotificationKindName = (typeof NOTIFICATION_KINDS)[number];

export type NotificationPrefs = Record<NotificationKindName, boolean>;

export function defaultPrefs(): NotificationPrefs {
  return {
    booking: true, triage: true, inbox: true, order: true,
    inventory: true, reminder: true, announcement: true, team: true,
  };
}

export function normalizePrefs(raw: unknown): NotificationPrefs {
  const prefs = defaultPrefs();
  if (raw && typeof raw === 'object') {
    for (const kind of NOTIFICATION_KINDS) {
      const v = (raw as Record<string, unknown>)[kind];
      if (typeof v === 'boolean') prefs[kind] = v;
    }
  }
  return prefs;
}

/** Who is looking: id drives recipient/actor rules, role the kind table. */
export interface NotificationViewer {
  id: string;
  role: AccessRole;
}

type VisibleFields = Pick<
  ClinicNotification,
  'kind' | 'urgent' | 'reminderScope' | 'actorId' | 'recipientUserId'
  | 'recipientRole'
>;

/**
 * Visibility (lib/access.ts notificationVisible mirror, slice C):
 * - Super admin and admin see everything, including their own actions —
 *   they are the oversight surface (leave decisions, order cancels and
 *   announcements are admin-only actions whose notifications would
 *   otherwise be invisible to everyone but the recipient). In particular
 *   recipientRole 'ADMIN' rows are also visible to the super admin.
 * - recipientUserId set: only that user (plus admin). This wins over
 *   the kind table, so e.g. a TEAM leave decision reaches the
 *   requester even though team rows are otherwise admin-only.
 * - A non-admin actor never sees their own action echoed back, unless
 *   they are the recipient (assigning a thread to yourself).
 * - recipientRole set: only that role (plus admin), instead of the
 *   kind table — this is how grooming booking requests reach Staff &
 *   Groomer even though legacy booking rows are doctor-only.
 * - Otherwise the legacy kind table: doctor booking + urgent triage +
 *   inbox + clinical reminders + announcements; staff inbox + order +
 *   inventory + grooming reminders + announcements; team admin-only.
 */
export function notificationVisible(
  viewer: NotificationViewer,
  n: VisibleFields,
): boolean {
  if (viewer.role === 'SUPER_ADMIN' || viewer.role === 'ADMIN') return true;
  if (n.recipientUserId) return n.recipientUserId === viewer.id;
  if (n.actorId && n.actorId === viewer.id) return false;
  if (n.recipientRole) return n.recipientRole === viewer.role;
  switch (n.kind) {
    case 'BOOKING':
      return viewer.role === 'DOCTOR';
    case 'TRIAGE':
      return viewer.role === 'DOCTOR' && n.urgent === true;
    case 'INBOX':
      return true;
    case 'ORDER':
    case 'INVENTORY':
      return viewer.role === 'STAFF_GROOMER';
    case 'REMINDER':
      return (
        (viewer.role === 'DOCTOR' && n.reminderScope === 'CLINICAL') ||
        (viewer.role === 'STAFF_GROOMER' && n.reminderScope === 'GROOMING')
      );
    case 'ANNOUNCEMENT':
      return true;
    case 'TEAM':
      return false;
  }
}

/** Backend AccessRole -> frontend AccessRole (lib/access.ts). */
export function frontendRole(role: AccessRole): string {
  return role === 'SUPER_ADMIN'
    ? 'superAdmin'
    : role === 'ADMIN'
      ? 'admin'
      : role === 'DOCTOR'
        ? 'vet'
        : 'staffGroomer';
}

export function mapNotification(n: ClinicNotification) {
  return {
    id: n.id,
    kind: n.kind.toLowerCase(),
    title: n.title,
    body: n.body,
    at: n.at,
    read: n.read,
    href: n.href,
    urgent: n.urgent ?? undefined,
    reminderScope: n.reminderScope?.toLowerCase(),
    actorId: n.actorId ?? undefined,
    recipientUserId: n.recipientUserId ?? undefined,
    recipientRole: n.recipientRole
      ? frontendRole(n.recipientRole)
      : undefined,
    sourceRef: n.sourceRef ?? undefined,
    event: n.event ?? undefined,
  };
}

// ------------------------------------------------------------------ emit

/** Legacy clinic toggles (ClinicSettings) that gate generation. */
export type NotificationGate =
  | 'bookingRequests'
  | 'triageAlerts'
  | 'pickupReady';

const GATE_FIELD: Record<NotificationGate, string> = {
  bookingRequests: 'notifBookingRequests',
  triageAlerts: 'notifTriageAlerts',
  pickupReady: 'notifPickupReady',
};

export interface NotificationEmitInput {
  kind: NotificationKind;
  title: string;
  body: string;
  href: string;
  urgent?: boolean;
  reminderScope?: ReminderScope;
  /** Who caused it; null for system/pending-state rows (invite pending)
   *  so the admin who invited still sees it as an open item. */
  actorId?: string | null;
  recipientUserId?: string | null;
  recipientRole?: AccessRole | null;
  /** "<entity>:<id>", e.g. "appointment:abc123". */
  sourceRef?: string | null;
  /** Transition name, e.g. "booking-request", "order-ready". */
  event?: string | null;
  /**
   * Idempotency key: emit upserts on it and a repeat emit is a no-op
   * (original row, read state and timestamp preserved). Scheme is
   * "<kind>:<event>:<entityId>" plus a discriminator only where a
   * repeat is a legitimately new event that no undo retracts first
   * (reschedule target time, team status flips). Undo paths retract
   * (delete) the row, so re-doing the action emits it fresh/unread.
   */
  dedupeKey?: string | null;
  /** Clinic toggle that must be on for this row to be generated. */
  gate?: NotificationGate;
}

export type NotificationRetractSelector =
  | { dedupeKey: string }
  | { sourceRef: string; event?: string; events?: string[] };

/** Prisma client or an interactive-transaction client. */
export type NotificationDb = Prisma.TransactionClient;

/** lib/data.ts LOW_STOCK_AT mirror (inventory.service keeps its own
 *  export; importing it here would cycle commerce -> comms). */
export const STOCK_LOW_AT = 6;

type StockLevel = 'ok' | 'low' | 'out';

function stockLevel(stock: number): StockLevel {
  if (stock <= 0) return 'out';
  return stock <= STOCK_LOW_AT ? 'low' : 'ok';
}

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /**
   * Generate one notification. Pass the caller's transaction client
   * when the mutation is transactional — emit then commits/rolls back
   * with it and errors propagate. Without a client, prefer emitSafe
   * after the mutation + audit so a notification failure cannot fail
   * an already-committed user action.
   * Returns the row, or null when a clinic toggle gates it off.
   */
  async emit(
    input: NotificationEmitInput,
    client?: NotificationDb,
  ): Promise<ClinicNotification | null> {
    const db = client ?? this.prisma;
    if (input.gate) {
      const settings = await db.clinicSettings.findUnique({
        where: { id: 'current' },
        select: {
          notifBookingRequests: true,
          notifTriageAlerts: true,
          notifPickupReady: true,
        },
      });
      // No settings row yet = defaults = every toggle on.
      const field = GATE_FIELD[input.gate] as keyof NonNullable<
        typeof settings
      >;
      if (settings && settings[field] === false) return null;
    }
    const data = {
      kind: input.kind,
      title: input.title,
      body: input.body,
      href: input.href,
      urgent: input.urgent ?? null,
      reminderScope: input.reminderScope ?? null,
      actorId: input.actorId ?? null,
      recipientUserId: input.recipientUserId ?? null,
      recipientRole: input.recipientRole ?? null,
      sourceRef: input.sourceRef ?? null,
      event: input.event ?? null,
      dedupeKey: input.dedupeKey ?? null,
    };
    if (input.dedupeKey) {
      return db.clinicNotification.upsert({
        where: { dedupeKey: input.dedupeKey },
        create: data,
        update: {},
      });
    }
    return db.clinicNotification.create({ data });
  }

  /** emit for non-transactional callers: log and swallow failures. */
  async emitSafe(input: NotificationEmitInput): Promise<void> {
    try {
      await this.emit(input);
    } catch (err) {
      this.logger.error(
        `Notification emit failed (${input.event ?? input.kind} ` +
          `${input.sourceRef ?? ''}): ${String(err)}`,
      );
    }
  }

  /**
   * Delete generated rows matching the selector (undo paths). Deleting
   * rather than marking read is what lets a later re-do emit the same
   * dedupeKey fresh. Returns how many rows were removed.
   */
  async retract(
    selector: NotificationRetractSelector,
    client?: NotificationDb,
  ): Promise<number> {
    const db = client ?? this.prisma;
    const where =
      'dedupeKey' in selector
        ? { dedupeKey: selector.dedupeKey }
        : {
            sourceRef: selector.sourceRef,
            ...(selector.events
              ? { event: { in: selector.events } }
              : selector.event
                ? { event: selector.event }
                : {}),
          };
    const { count } = await db.clinicNotification.deleteMany({ where });
    return count;
  }

  /** retract for non-transactional callers: log and swallow failures. */
  async retractSafe(selector: NotificationRetractSelector): Promise<void> {
    try {
      await this.retract(selector);
    } catch (err) {
      this.logger.error(
        `Notification retract failed (${JSON.stringify(selector)}): ` +
          String(err),
      );
    }
  }

  /**
   * Low/out-of-stock crossing detection, shared by every stock-moving
   * path (adjust, product update/add, order pickup deduct + restocks,
   * PO receive/unreceive). Emits only when the level changes:
   * ok->low, ok/low->out (replacing the low row), out->low (partial
   * restock, replacing the out row); crossing back to ok retracts the
   * low/out rows so a later drop re-emits. Same-level moves (5 -> 3)
   * emit nothing — the existing row stands. prev=null means a newly
   * added product: initial low/out stock notifies at once.
   * One row per product+level via dedupeKey "inventory:<id>:low|out".
   */
  async checkStockCrossing(
    input: {
      productId: string;
      productName: string;
      prev: number | null;
      next: number;
      actorId?: string | null;
    },
    client?: NotificationDb,
  ): Promise<void> {
    const prevLevel: StockLevel =
      input.prev === null ? 'ok' : stockLevel(input.prev);
    const nextLevel = stockLevel(input.next);
    if (prevLevel === nextLevel) return;
    const sourceRef = `product:${input.productId}`;
    if (nextLevel === 'ok') {
      await this.retract(
        { sourceRef, events: ['low-stock', 'out-of-stock'] },
        client,
      );
      return;
    }
    // Replace the other level's row (low -> out, out -> low).
    await this.retract(
      {
        sourceRef,
        event: nextLevel === 'out' ? 'low-stock' : 'out-of-stock',
      },
      client,
    );
    await this.emit(
      {
        kind: 'INVENTORY',
        title:
          nextLevel === 'out'
            ? `Out of stock: ${input.productName}`
            : `Low stock: ${input.productName}`,
        body:
          nextLevel === 'out'
            ? `${input.productName} is out of stock — reorder soon.`
            : `${input.next} unit${input.next === 1 ? '' : 's'} left — running low.`,
        href: '/inventory',
        actorId: input.actorId ?? null,
        sourceRef,
        event: nextLevel === 'out' ? 'out-of-stock' : 'low-stock',
        dedupeKey: `inventory:${input.productId}:${nextLevel}`,
      },
      client,
    );
  }

  /** checkStockCrossing for non-transactional callers. */
  async checkStockCrossingSafe(input: {
    productId: string;
    productName: string;
    prev: number | null;
    next: number;
    actorId?: string | null;
  }): Promise<void> {
    try {
      await this.checkStockCrossing(input);
    } catch (err) {
      this.logger.error(
        `Stock notification check failed (${input.productId}): ` +
          String(err),
      );
    }
  }

  // ----------------------------------------------------------------- read

  /** Role/recipient-scoped + own prefs-filtered list, newest first. */
  async list(actor: AuthenticatedUser) {
    const [rows, prefs] = await Promise.all([
      this.prisma.clinicNotification.findMany({ orderBy: { at: 'desc' } }),
      this.getPrefs(actor),
    ]);
    return rows
      .filter(
        (n) =>
          notificationVisible(actor, n) &&
          prefs[n.kind.toLowerCase() as NotificationKindName],
      )
      .map(mapNotification);
  }

  async unreadCount(actor: AuthenticatedUser) {
    const list = await this.list(actor);
    return { count: list.filter((n) => !n.read).length };
  }

  async markRead(actor: AuthenticatedUser, id: string) {
    const n = await this.mustFindVisible(actor, id);
    const updated = n.read
      ? n
      : await this.prisma.clinicNotification.update({
          where: { id }, data: { read: true },
        });
    return mapNotification(updated);
  }

  async unmarkRead(actor: AuthenticatedUser, id: string) {
    await this.mustFindVisible(actor, id);
    const updated = await this.prisma.clinicNotification.update({
      where: { id }, data: { read: false },
    });
    return mapNotification(updated);
  }

  async markAllRead(actor: AuthenticatedUser) {
    const rows = await this.prisma.clinicNotification.findMany();
    const ids = rows
      .filter((n) => notificationVisible(actor, n) && !n.read)
      .map((n) => n.id);
    if (ids.length > 0) {
      await this.prisma.clinicNotification.updateMany({
        where: { id: { in: ids } }, data: { read: true },
      });
    }
    return this.list(actor);
  }

  /** Undo of mark-all: caller snapshot of previously-unread ids. */
  async restoreUnread(actor: AuthenticatedUser, ids: string[]) {
    const rows = await this.prisma.clinicNotification.findMany({
      where: { id: { in: ids } },
    });
    const visible = rows
      .filter((n) => notificationVisible(actor, n))
      .map((n) => n.id);
    if (visible.length > 0) {
      await this.prisma.clinicNotification.updateMany({
        where: { id: { in: visible } }, data: { read: false },
      });
    }
    return this.list(actor);
  }

  // ------------------------------------------------------------ own prefs

  async getPrefs(actor: AuthenticatedUser): Promise<NotificationPrefs> {
    const user = await this.prisma.user.findUnique({
      where: { id: actor.id },
      select: { notificationPrefs: true },
    });
    return normalizePrefs(user?.notificationPrefs);
  }

  async updatePref(
    actor: AuthenticatedUser, kind: string, value: boolean,
  ): Promise<NotificationPrefs> {
    if (!NOTIFICATION_KINDS.includes(kind as NotificationKindName)) {
      throw new BadRequestException(`Unknown notification type ${kind}`);
    }
    if (typeof value !== 'boolean') {
      throw new BadRequestException('Invalid preference value.');
    }
    const prefs = await this.getPrefs(actor);
    prefs[kind as NotificationKindName] = value;
    await this.savePrefs(actor, prefs);
    return prefs;
  }

  async resetPrefs(actor: AuthenticatedUser): Promise<NotificationPrefs> {
    const prefs = defaultPrefs();
    await this.savePrefs(actor, prefs);
    return prefs;
  }

  async restorePrefs(
    actor: AuthenticatedUser,
    input: Record<string, unknown>,
  ): Promise<NotificationPrefs> {
    const prefs = defaultPrefs();
    for (const kind of NOTIFICATION_KINDS) {
      const v = input?.[kind];
      if (typeof v !== 'boolean') {
        throw new BadRequestException(`Invalid preference for ${kind}.`);
      }
      prefs[kind] = v;
    }
    await this.savePrefs(actor, prefs);
    return prefs;
  }

  private async savePrefs(
    actor: AuthenticatedUser, prefs: NotificationPrefs,
  ): Promise<void> {
    await this.prisma.user.update({
      where: { id: actor.id },
      data: { notificationPrefs: prefs as never },
    });
    await this.audit.record({
      actorId: actor.id, actorName: actor.name,
      action: 'Updated notification preferences', target: actor.name,
      detail: 'Notification type preferences changed in Settings.',
    });
  }

  private async mustFindVisible(
    actor: AuthenticatedUser, id: string,
  ): Promise<ClinicNotification> {
    const n = await this.prisma.clinicNotification.findUnique({
      where: { id },
    });
    if (!n) throw new NotFoundException(`Unknown notification ${id}`);
    if (!notificationVisible(actor, n)) {
      throw new ForbiddenException('That notification is not for your role.');
    }
    return n;
  }
}
