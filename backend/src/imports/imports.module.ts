import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { registerQueues } from '../queues/queues';
import { ImportsController } from './imports.controller';
import { ImportsService } from './imports.service';

@Module({
  imports: [AuthModule, registerQueues('ocr')],
  controllers: [ImportsController],
  providers: [ImportsService],
  exports: [ImportsService],
})
export class ImportsModule {}
