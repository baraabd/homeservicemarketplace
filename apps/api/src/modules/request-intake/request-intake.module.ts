import { Module } from '@nestjs/common';
import { AuthenticationModule } from '../iam/authentication/authentication.module';
import { RequestIntakeController } from './request-intake.controller';
import { RequestIntakeService } from './request-intake.service';
import { RequestIntakeAiService } from './request-intake-ai.service';

@Module({
  imports: [AuthenticationModule],
  controllers: [RequestIntakeController],
  providers: [RequestIntakeService, RequestIntakeAiService],
  exports: [RequestIntakeService],
})
export class RequestIntakeModule {}
