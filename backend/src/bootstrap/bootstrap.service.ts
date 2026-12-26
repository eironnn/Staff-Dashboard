import { Injectable } from '@nestjs/common';
import { can, loadOverrides, type Capability } from '../access/capabilities';
import { AdminService } from '../admin/admin.service';
import { SettingsService } from '../admin/settings.service';
import { AppointmentsService } from '../appointments/appointments.service';
import type { AuthenticatedUser } from '../auth/authenticated-user';
import { ClientsService } from '../clients/clients.service';
import { BillingService } from '../commerce/billing.service';
import { InventoryService } from '../commerce/inventory.service';
import { OrdersService } from '../commerce/orders.service';
import { AnnouncementsService } from '../comms/announcements.service';
import { NotificationsService } from '../comms/notifications.service';
import { TemplatesService } from '../comms/templates.service';
import { InboxService } from '../inbox/inbox.service';
import { PetsService } from '../pets/pets.service';
import { PrismaService } from '../prisma/prisma.service';
import { RemindersService } from '../reminders/reminders.service';
import { ServicesService } from '../services/services.service';
import { StaffService } from '../staff/staff.service';
import { TriageService } from '../triage/triage.service';

/**
 * One-request dashboard hydration aggregate (performance pass).
 *
 * The frontend previously fired ~42 HTTP requests per page load (31
 * collections + one record per pet + one detail per inbox thread + one
 * availability per staff member), each paying the Vercel->Render round
 * trip and counting against the 100/min IP throttler. This endpoint
 * returns exactly the same payloads those endpoints returned, gathered
 * server-side in parallel over the DB connection.
 *
 * Authorization parity: collections whose list endpoint is capability-
 * gated are included only when the actor holds that capability (live
 * overrides included); billing/triage services assert internally and
 * their ForbiddenException is mapped to the same empty hydration the
 * frontend used on a 403. Ungated collections match their endpoints
 * (any authenticated role).
 */
@Injectable()
export class BootstrapService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly staff: StaffService,
    private readonly pets: PetsService,
    private readonly appointments: AppointmentsService,
    private readonly clients: ClientsService,
    private readonly reminders: RemindersService,
    private readonly triage: TriageService,
    private readonly inbox: InboxService,
    private readonly inventory: InventoryService,
    private readonly orders: OrdersService,
    private readonly billing: BillingService,
    private readonly announcements: AnnouncementsService,
    private readonly notifications: NotificationsService,
    private readonly templates: TemplatesService,
    private readonly admin: AdminService,
    private readonly settings: SettingsService,
    private readonly services: ServicesService,
  ) {}

  /** Forbidden (403 parity) -> fallback; any other error still throws. */
  private async orEmpty<T>(fallback: T, run: () => Promise<T>): Promise<T> {
    try {
      return await run();
    } catch (err) {
      if ((err as { status?: number })?.status === 403) return fallback;
      throw err;
    }
  }

  async bootstrap(actor: AuthenticatedUser) {
    const overrides = await loadOverrides(this.prisma);
    const allowed = (cap: Capability) => can(actor.role, cap, overrides);
    const gated = <T>(cap: Capability, fallback: T, run: () => Promise<T>) =>
      allowed(cap) ? run() : Promise.resolve(fallback);

    const [
      staff,
      petRows,
      appointments,
      queue,
      waitlist,
      recurringRules,
      clients,
      reminders,
      triage,
      threadRows,
      products,
      batches,
      suppliers,
      purchaseOrders,
      orders,
      invoices,
      refunds,
      dayClose,
      announcements,
      notifications,
      templates,
      leaveRequests,
      branches,
      feedback,
      audit,
      settings,
      permissions,
      notificationPrefs,
      profile,
      services,
      promoCodes,
    ] = await Promise.all([
      gated('teamView', [] as Awaited<ReturnType<StaffService['list']>>, () =>
        this.staff.list(),
      ),
      this.pets.list(),
      this.appointments.list(),
      this.appointments.queue(),
      this.appointments.waitlist(),
      this.appointments.recurringRules(),
      this.clients.list(),
      this.reminders.list(),
      this.orEmpty([], () => this.triage.list(actor)),
      this.inbox.list(),
      this.inventory.listProducts(),
      this.inventory.listBatches(),
      this.inventory.listSuppliers(),
      this.inventory.listPurchaseOrders(),
      this.orders.list(),
      this.orEmpty([], () => this.billing.listInvoices(actor)),
      this.orEmpty([], () => this.billing.listRefunds(actor)),
      this.orEmpty(null, () => this.billing.getDayClose(actor)),
      this.announcements.list(),
      this.notifications.list(actor),
      this.templates.list(),
      gated('teamManage', [] as Awaited<ReturnType<AdminService['listLeave']>>, () =>
        this.admin.listLeave(),
      ),
      this.admin.listBranches(),
      gated('analytics', [] as unknown as Awaited<ReturnType<AdminService['listFeedback']>>, () =>
        this.admin.listFeedback(),
      ),
      gated(
        'auditLog',
        [] as unknown as Awaited<ReturnType<AdminService['listAudit']>>,
        () => this.admin.listAudit({ limit: 200 }),
      ),
      this.settings.get(),
      gated(
        'rolesEditor',
        null as Awaited<ReturnType<AdminService['getPermissions']>> | null,
        () => this.admin.getPermissions(),
      ),
      this.notifications.getPrefs(actor),
      gated(
        'settingsSelf',
        null as Awaited<ReturnType<SettingsService['getOwnProfile']>> | null,
        () => this.settings.getOwnProfile(actor),
      ),
      this.services.list(),
      this.orEmpty([], () => this.billing.listPromoCodes(actor)),
    ]);

    // Former per-item fan-outs, now server-side parallel queries.
    const clinical = staff.filter((s) => s.role !== 'ADMIN');
    const [petRecords, threadDetails, availability] = await Promise.all([
      Promise.all(
        petRows.map((p) =>
          this.orEmpty(null, () => this.pets.record(p.id)),
        ),
      ),
      Promise.all(
        (threadRows as { id: string }[]).map((t) =>
          this.orEmpty(null, () => this.inbox.get(t.id)),
        ),
      ),
      Promise.all(
        clinical.map(async (s) => {
          const row = await this.orEmpty(null, () =>
            this.staff.getWeeklyHours(s.id),
          );
          return (
            row ?? {
              staffId: s.id,
              days: Array.from({ length: 7 }, (_, day) => ({
                day,
                enabled: false,
                blocks: [] as { start: string; end: string }[],
              })),
            }
          );
        }),
      ),
    ]);

    return {
      staff,
      pets: petRows,
      petRecords,
      appointments,
      queue,
      waitlist,
      recurringRules,
      clients,
      reminders,
      triage,
      threads: threadRows,
      threadDetails,
      products,
      batches,
      suppliers,
      purchaseOrders,
      orders,
      invoices,
      refunds,
      dayClose,
      announcements,
      notifications,
      templates,
      leaveRequests,
      branches,
      feedback,
      audit,
      settings,
      permissions,
      notificationPrefs,
      profile,
      services,
      promoCodes,
      availability,
    };
  }
}
