import { Controller, Get, Header } from '@nestjs/common';
import {
  type AppStartupResponse,
  readSplashDuration,
  SPLASH_DURATION,
} from '@homeservicemarketplace/contracts';

import { PlatformSettingRepository } from '../../../infrastructure/persistence/settings/platform-setting.repository';
import { Public } from '../../iam/authentication/decorators/public.decorator';

/** Before sign-in, read only the fixed public key and return no administrative metadata. */
@Controller({ path: 'app', version: '1' })
export class AppStartupController {
  constructor(private readonly settings: PlatformSettingRepository) {}

  @Public()
  @Get('startup')
  @Header('Cache-Control', 'no-store')
  async getStartup(): Promise<AppStartupResponse> {
    const row = await this.settings.findByKey(SPLASH_DURATION.key);
    return { splashDurationSeconds: readSplashDuration(row?.value) };
  }
}
