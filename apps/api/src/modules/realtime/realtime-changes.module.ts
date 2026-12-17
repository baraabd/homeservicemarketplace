import { Global, Module } from '@nestjs/common';
import { RealtimeChangesService } from './realtime-changes.service';

@Global()
@Module({
  providers: [RealtimeChangesService],
  exports: [RealtimeChangesService],
})
export class RealtimeChangesModule {}
