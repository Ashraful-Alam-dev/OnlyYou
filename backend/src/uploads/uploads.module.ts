import { Body, Controller, Delete, HttpCode, Module, Param, ParseUUIDPipe, Post, Put, UseGuards } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { Auth, NotSuspendedGuard, VerifiedGuard } from '../auth/guards';
import type { AccessClaims } from '../auth/tokens';
import { ConfirmUploadDto, ReorderPhotosDto, SignUploadDto } from '../profiles/dto';
import { ProfilesModule } from '../profiles/profiles.module';
import { UploadsService } from './uploads.service';

/** /api/uploads/*: sign → (browser uploads to Cloudinary) → confirm. */
@Controller('uploads')
@UseGuards(VerifiedGuard, NotSuspendedGuard)
export class UploadsController {
  constructor(private readonly uploads: UploadsService) {}

  @Post('sign')
  @HttpCode(201)
  sign(@Auth() auth: AccessClaims, @Body() _dto: SignUploadDto) {
    return this.uploads.signPhoto(auth.sub);
  }

  @Post('confirm')
  @HttpCode(200)
  confirm(@Auth() auth: AccessClaims, @Body() dto: ConfirmUploadDto) {
    return this.uploads.confirmPhoto(auth.sub, dto);
  }
}

/** /api/me/photos: order and delete. */
@Controller('me/photos')
@UseGuards(VerifiedGuard, NotSuspendedGuard)
export class PhotosController {
  constructor(private readonly uploads: UploadsService) {}

  @Put('order')
  reorder(@Auth() auth: AccessClaims, @Body() dto: ReorderPhotosDto) {
    return this.uploads.reorder(auth.sub, dto.ids);
  }

  @Delete(':id')
  remove(@Auth() auth: AccessClaims, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.uploads.remove(auth.sub, id);
  }
}

@Module({
  imports: [AuthModule, ProfilesModule],
  controllers: [UploadsController, PhotosController],
  providers: [UploadsService],
})
export class UploadsModule {}
