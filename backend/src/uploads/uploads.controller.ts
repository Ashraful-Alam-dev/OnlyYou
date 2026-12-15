import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { Auth, MembersOnlyGuard, NotSuspendedGuard, VerifiedGuard } from '../auth/guards';
import type { AccessClaims } from '../auth/tokens';
import { ConfirmUploadDto, ReorderPhotosDto, SignUploadDto } from '../profiles/dto';
import { UploadsService } from './uploads.service';

/** /api/uploads/*: sign → (browser uploads to Cloudinary) → confirm → (photos: poll status). */
@Controller('uploads')
@UseGuards(MembersOnlyGuard, VerifiedGuard, NotSuspendedGuard)
export class UploadsController {
  constructor(private readonly uploads: UploadsService) {}

  @Post('sign')
  @HttpCode(201)
  sign(@Auth() auth: AccessClaims, @Body() dto: SignUploadDto) {
    return dto.kind === 'pdf' ? this.uploads.signPdf(auth.sub) : this.uploads.signPhoto(auth.sub);
  }

  /** 200 when done (a CV, or a photo confirmed again); 202 when a photo was queued. */
  @Post('confirm')
  @HttpCode(200)
  async confirm(@Auth() auth: AccessClaims, @Body() dto: ConfirmUploadDto, @Res({ passthrough: true }) res: Response) {
    const out = await this.uploads.confirm(auth.sub, dto);
    if ('status' in out && out.status === 'processing') res.status(202);
    return out;
  }

  @Get(':id/status')
  status(@Auth() auth: AccessClaims, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.uploads.photoStatus(auth.sub, id);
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
