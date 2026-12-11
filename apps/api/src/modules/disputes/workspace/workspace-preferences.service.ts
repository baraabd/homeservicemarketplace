import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { PrismaService } from '../../../infrastructure/prisma/prisma.service';
import { AppError } from '../../../shared/errors/app-error';
const preference = z.object({ enabled: z.boolean(), language: z.enum(['en', 'ar']) }).strict();
type NotificationPreference = { enabled: boolean; language: 'en' | 'ar' };
@Injectable()
export class WorkspacePreferences {
  constructor(private readonly prisma: PrismaService) {}
  async read(userId: string): Promise<NotificationPreference> {
    const row = await this.prisma.client.disputeNotificationPreference.findUnique({
      where: { userId },
    });
    return { enabled: row?.enabled ?? true, language: row?.language === 'ar' ? 'ar' : 'en' };
  }
  async save(userId: string, raw: unknown): Promise<NotificationPreference> {
    const p = preference.safeParse(raw);
    if (!p.success) throw new AppError('VALIDATION_ERROR', 'Invalid notification preference.', 400);
    // Project the validated values into the finite response contract. Never
    // echo an input object, even after schema validation (CodeQL alert #44).
    const safe: NotificationPreference = {
      enabled: p.data.enabled === true,
      language: p.data.language === 'ar' ? 'ar' : 'en',
    };
    await this.prisma.client.disputeNotificationPreference.upsert({
      where: { userId },
      create: { userId, ...safe },
      update: safe,
    });
    return safe;
  }
}
