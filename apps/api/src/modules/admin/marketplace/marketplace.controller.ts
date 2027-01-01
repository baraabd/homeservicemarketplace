import { Controller, Get, Header, Injectable, Param, UseGuards } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { normalizeEntityCode, isValidEntityCode } from '@homeservicemarketplace/contracts';
import { IsIn, Matches } from 'class-validator';
import { JwtAuthGuard } from '../../iam/authentication/guards/jwt-auth.guard';
import { Permissions } from '../../iam/authorization/decorators/permissions.decorator';
import { Roles } from '../../iam/authorization/decorators/roles.decorator';
import { CurrentAdminGuard } from '../../iam/authorization/guards/current-admin.guard';
import { RolesGuard } from '../../iam/authorization/guards/roles.guard';
import { marketplaceSelect, type MarketplaceKind } from './marketplace-record';
import { AdminMarketplaceService } from './marketplace.service';

const REQUIRED = ['user:read:any'] as const;

@Injectable()
class MarketplaceReadGuard extends CurrentAdminGuard {
  protected override readonly requiredPermissions = REQUIRED;
}

class RecordParams {
  @IsIn(Object.keys(marketplaceSelect))
  kind!: MarketplaceKind;

  @Transform(({ value }: { value: unknown }) => {
    if (typeof value !== 'string' || value.length > 128) return value;
    const code = normalizeEntityCode(value);
    return isValidEntityCode(code) ? code : value;
  })
  @Matches(/^[A-Za-z0-9_-]{1,128}$/)
  id!: string;
}

@UseGuards(JwtAuthGuard, RolesGuard, MarketplaceReadGuard)
@Roles('admin')
@Permissions(...REQUIRED)
@Controller({ path: 'admin/marketplace', version: '1' })
export class AdminMarketplaceController {
  constructor(private readonly marketplace: AdminMarketplaceService) {}

  @Get(':kind/:id')
  @Header('Cache-Control', 'private, no-store')
  read(@Param() { kind, id }: RecordParams) {
    return this.marketplace.read(kind, id);
  }
}
