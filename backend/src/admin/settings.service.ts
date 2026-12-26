import {
  BadRequestException, Injectable, NotFoundException,
} from '@nestjs/common';
import type { ClinicSettings } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import type { AuthenticatedUser } from '../auth/authenticated-user';
import { PrismaService } from '../prisma/prisma.service';
import type {
  UpdateBookingPrefsDto, UpdateClinicProfileDto,
  UpdateLegacyNotificationDto, UpdateOwnProfileDto,
} from './dto';

export const DEFAULT_SETTINGS = {
  clinicName: 'CarePaws Veterinary Clinic',
  clinicPhone: '+63 2 8712 4409',
  clinicAddress: 'Unit 12, Greenhills Shopping Centre, Shaw Blvd',
  clinicHours: 'Mon–Sat, 9:00 AM – 6:00 PM',
  slotMinutes: 30,
  reminderLeadHours: 24,
  notifBookingRequests: true,
  notifTriageAlerts: true,
  notifPickupReady: true,
  appearance: 'system',
};

export function mapSettings(row: ClinicSettings | null) {
  const s = row ?? DEFAULT_SETTINGS;
  return {
    notifications: {
      bookingRequests: s.notifBookingRequests,
      triageAlerts: s.notifTriageAlerts,
      pickupReady: s.notifPickupReady,
    },
    clinic: {
      name: s.clinicName, phone: s.clinicPhone,
      address: s.clinicAddress, hours: s.clinicHours,
    },
    booking: {
      slotMinutes: s.slotMinutes,
      reminderLeadHours: s.reminderLeadHours,
    },
    appearance: s.appearance,
  };
}

/** Clinic settings (admin edit) + own profile (self-service). */
@Injectable()
export class SettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async get() {
    const row = await this.prisma.clinicSettings.findUnique({
      where: { id: 'current' },
    });
    return mapSettings(row);
  }

  private async ensure(): Promise<ClinicSettings> {
    return this.prisma.clinicSettings.upsert({
      where: { id: 'current' },
      update: {},
      create: { id: 'current', ...DEFAULT_SETTINGS },
    });
  }

  async updateClinicProfile(
    actor: AuthenticatedUser, dto: UpdateClinicProfileDto,
  ) {
    await this.ensure();
    const row = await this.prisma.clinicSettings.update({
      where: { id: 'current' },
      data: {
        ...(dto.name !== undefined ? { clinicName: dto.name } : {}),
        ...(dto.phone !== undefined ? { clinicPhone: dto.phone } : {}),
        ...(dto.address !== undefined ? { clinicAddress: dto.address } : {}),
        ...(dto.hours !== undefined ? { clinicHours: dto.hours } : {}),
      },
    });
    await this.audit.record({
      actorId: actor.id, actorName: actor.name,
      action: 'Updated clinic profile', target: 'Settings',
      detail: 'Clinic profile updated.',
    });
    return mapSettings(row);
  }

  async updateBookingPrefs(
    actor: AuthenticatedUser, dto: UpdateBookingPrefsDto,
  ) {
    await this.ensure();
    const row = await this.prisma.clinicSettings.update({
      where: { id: 'current' },
      data: {
        ...(dto.slotMinutes !== undefined
          ? { slotMinutes: dto.slotMinutes } : {}),
        ...(dto.reminderLeadHours !== undefined
          ? { reminderLeadHours: dto.reminderLeadHours } : {}),
      },
    });
    await this.audit.record({
      actorId: actor.id, actorName: actor.name,
      action: 'Updated booking preferences', target: 'Settings',
      detail: 'Booking preferences updated.',
    });
    return mapSettings(row);
  }

  /** Legacy clinic-wide notification toggles (admin only, frontend parity). */
  async updateLegacyNotification(
    actor: AuthenticatedUser, dto: UpdateLegacyNotificationDto,
  ) {
    await this.ensure();
    const field = {
      bookingRequests: 'notifBookingRequests',
      triageAlerts: 'notifTriageAlerts',
      pickupReady: 'notifPickupReady',
    }[dto.key] as 'notifBookingRequests';
    const row = await this.prisma.clinicSettings.update({
      where: { id: 'current' },
      data: { [field]: dto.value },
    });
    await this.audit.record({
      actorId: actor.id, actorName: actor.name,
      action: 'Updated notification setting', target: 'Settings',
      detail: `${dto.key} set to ${dto.value ? 'on' : 'off'}.`,
    });
    return mapSettings(row);
  }

  // ------------------------------------------------------------ own profile

  async getOwnProfile(actor: AuthenticatedUser) {
    const user = await this.prisma.user.findUnique({
      where: { id: actor.id },
    });
    if (!user) throw new NotFoundException('Account not found.');
    return {
      name: user.name,
      email: user.email,
      phone: user.contact ?? '',
      // Per-user appearance (Slice C): applied on login across
      // devices; localStorage is only the pre-paint cache.
      appearance: (user.appearance ?? 'SYSTEM').toLowerCase(),
    };
  }

  async updateOwnProfile(
    actor: AuthenticatedUser, dto: UpdateOwnProfileDto,
  ) {
    // Own account only: the row is always actor.id, never a client-sent
    // id (no IDOR surface). Appearance-only writes skip profile-field
    // validation so the theme toggle never fails on an empty phone.
    const appearance =
      dto.appearance === undefined
        ? undefined
        : (dto.appearance.toUpperCase() as 'SYSTEM' | 'LIGHT' | 'DARK');
    if (
      appearance !== undefined &&
      dto.name === undefined &&
      dto.email === undefined &&
      dto.phone === undefined
    ) {
      const updated = await this.prisma.user.update({
        where: { id: actor.id },
        data: { appearance },
      });
      await this.audit.record({
        actorId: actor.id, actorName: actor.name,
        action: 'Updated appearance', target: actor.role,
        detail: `Appearance set to ${appearance.toLowerCase()} in Settings.`,
      });
      return {
        name: updated.name,
        email: updated.email,
        phone: updated.contact ?? '',
        appearance: appearance.toLowerCase(),
      };
    }
    const current = await this.getOwnProfile(actor);
    const name = dto.name === undefined ? current.name : dto.name.trim();
    const email = (
      dto.email === undefined ? current.email : dto.email.trim()
    ).toLowerCase();
    const phone = dto.phone === undefined ? current.phone : dto.phone.trim();
    if (!name) throw new BadRequestException('Enter your name.');
    if (!/^\S+@\S+\.\S+$/.test(email)) {
      throw new BadRequestException('Enter a valid email address.');
    }
    if (!phone) throw new BadRequestException('Enter your phone number.');
    if (email !== current.email.toLowerCase()) {
      const clash = await this.prisma.user.findUnique({ where: { email } });
      if (clash && clash.id !== actor.id) {
        throw new BadRequestException('That email is already in use.');
      }
    }
    const updated = await this.prisma.user.update({
      where: { id: actor.id },
      data: {
        name, email, contact: phone,
        ...(appearance !== undefined ? { appearance } : {}),
      },
    });
    await this.audit.record({
      actorId: actor.id, actorName: actor.name,
      action: 'Updated own profile', target: actor.role,
      detail: 'Name, email, or phone changed in Settings.',
    });
    return {
      name: updated.name,
      email: updated.email,
      phone,
      appearance: (updated.appearance ?? 'SYSTEM').toLowerCase(),
    };
  }
}
