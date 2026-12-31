import { IsIn } from 'class-validator';
import type { MailLocale } from '../../../infrastructure/mail/mail-locale';

export class MailLocaleDto {
  @IsIn(['ar', 'en'])
  locale!: MailLocale;
}
