import { Body, Controller, Delete, HttpCode, Module, Param, ParseUUIDPipe, Post, Put, UseGuards } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { Auth, MembersOnlyGuard, NotSuspendedGuard, VerifiedGuard } from '../auth/guards';
import type { AccessClaims } from '../auth/tokens';
import { ConfirmUploadDto, ReorderPhotosDto, SignUploadDto } from '../profiles/dto';
import { ImportsModule } from '../imports/imports.service';
import { ProfilesModule } from '../profiles/profiles.module';
import { UploadsService } from './uploads.service';

/** /api/uploads/*: sign → (browser uploads to Cloudinary) → confirm. */
@Controller('uploads')
@UseGuards(MembersOnlyGuard, VerifiedGuard, NotSuspendedGuard)
export class UploadsController {
  constructor(private readonly uploads: UploadsService) {}

  @Post('sign')
  @HttpCode(201)
  sign(@Auth() auth: AccessClaims, @Body() dto: SignUploadDto) {
    return dto.kind === 'pdf' ? this.uploads.signPdf(auth.sub) : this.uploads.signPhoto(auth.sub);
  }

  @Post('confirm')
  @HttpCode(200)
  confirm(@Auth() auth: AccessClaims, @Body() dto: ConfirmUploadDto) {
    return this.uploads.confirm(auth.sub, dto);
  }
}

/** /api/me/photos: order and delete. */
@Controller('me/photos')
@UseGuards(MembersOnlyGuard, VerifiedGuard, NotSuspendedGuard)
export class PhotosController {
  constructor(private readonly uploads: UploadsService) {}

  @Put('order')
  reorder(@Auth() auth: AccessClaims, @Body() dto: ReorderPhotosDto) {
    return this.uploads.reorder(auth.sub, dto.ids);
  }

  /** Use the face found on my CV (an import's suggested photo) as one of my photos. */
  @Post('from-import/:importId')
  @HttpCode(201)
  fromImport(@Auth() auth: AccessClaims, @Param('importId', new ParseUUIDPipe()) importId: string) {
    return this.uploads.photoFromImport(auth.sub, importId);
  }

  @Delete(':id')
  remove(@Auth() auth: AccessClaims, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.uploads.remove(auth.sub, id);
  }
}

@Module({
  imports: [AuthModule, ProfilesModule, ImportsModule],
  controllers: [UploadsController, PhotosController],
  providers: [UploadsService],
})
export class UploadsModule {}
