import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { DiscoverModule } from '../discover/discover.module';
import { BestMatchController } from './best-match.controller';
import { BestMatchService } from './best-match.service';

@Module({
  imports: [AuthModule, DiscoverModule],
  controllers: [BestMatchController],
  providers: [BestMatchService],
})
export class MatchingModule {}
