import { Global, Injectable, Logger, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { v2 as cloudinary } from 'cloudinary';
import { timingSafeEqual } from 'node:crypto';

/** Image formats a photo may have (spec §4). */
export const PHOTO_FORMATS = ['jpg', 'png', 'webp'] as const;
/** 5 MB, for photos and PDFs alike. */
export const MAX_PHOTO_BYTES = 5 * 1024 * 1024;
export const MAX_PDF_BYTES = 5 * 1024 * 1024;

/**
 * thumb: square face crop for grids; full: the photo, at most 1080 px wide;
 * blurred: the full photo behind a heavy blur, for blind-date profiles (D-018).
 */
export type PhotoVariant = 'thumb' | 'full' | 'blurred';

const TRANSFORMS: Record<PhotoVariant, object[]> = {
  thumb: [{ width: 300, height: 300, crop: 'fill', gravity: 'face' }, { fetch_format: 'auto', quality: 'auto' }],
  full: [{ width: 1080, crop: 'limit' }, { fetch_format: 'auto', quality: 'auto' }],
  blurred: [{ effect: 'blur:2000' }, { width: 1080, crop: 'limit' }, { fetch_format: 'auto', quality: 'auto' }],
};

export type SignedUpload = {
  uploadUrl: string;
  fields: Record<string, string>;
};

export type StoredImage = { bytes: number; format: string; type: string; pages?: number };

/**
 * Everything OnlyYou asks of Cloudinary (D-004): sign a direct browser upload, check an upload
 * really happened, sign private delivery URLs, delete. Files are `type: authenticated`, so every
 * delivery URL needs a signature, and the signature covers the transformation too.
 * Tests replace `resource` and `destroy` with spies; the signing code always runs for real.
 */
@Injectable()
export class CloudinaryService {
  private readonly logger = new Logger('Cloudinary');
  readonly folder: string;
  private readonly cloudName: string;
  private readonly apiKey: string;
  private readonly apiSecret: string;

  constructor(config: ConfigService) {
    this.folder = config.getOrThrow<string>('CLOUDINARY_FOLDER');
    this.cloudName = config.getOrThrow<string>('CLOUDINARY_CLOUD_NAME');
    this.apiKey = config.getOrThrow<string>('CLOUDINARY_API_KEY');
    this.apiSecret = config.getOrThrow<string>('CLOUDINARY_API_SECRET');
    cloudinary.config({
      cloud_name: this.cloudName,
      api_key: this.apiKey,
      api_secret: this.apiSecret,
      secure: true,
    });
  }

  /**
   * The form fields for a direct upload from the browser. Every field except `file` and
   * `api_key` is covered by the signature, so the browser can't change the public id, make the
   * file public (`type`) or upload a format we don't allow.
   */
  signPhotoUpload(publicId: string): SignedUpload {
    return this.signUpload(publicId, PHOTO_FORMATS);
  }

  /** PDFs are stored as `image` resources too, so Cloudinary can render a page as a PNG for OCR. */
  signPdfUpload(publicId: string): SignedUpload {
    return this.signUpload(publicId, ['pdf']);
  }

  private signUpload(publicId: string, formats: readonly string[]): SignedUpload {
    const params = {
      public_id: publicId,
      timestamp: String(Math.floor(Date.now() / 1000)),
      type: 'authenticated',
      allowed_formats: formats.join(','),
    };
    const signature = cloudinary.utils.api_sign_request(params, this.apiSecret);
    return {
      uploadUrl: `https://api.cloudinary.com/v1_1/${this.cloudName}/image/upload`,
      fields: { ...params, api_key: this.apiKey, signature },
    };
  }

  /**
   * Cloudinary signs its upload response with our secret: sha1("public_id=…&version=…" + secret).
   * A match proves the browser didn't invent the upload. Compared in constant time.
   */
  verifyUploadResponse(publicId: string, version: string, signature: string): boolean {
    // Same call as the SDK's verify_api_response_signature (signature version 1), but with our
    // secret passed in and a constant-time compare. The typings only declare the first 2 args.
    const sign = cloudinary.utils.api_sign_request as (p: object, secret: string, algo: null, version: number) => string;
    const expected = sign({ public_id: publicId, version }, this.apiSecret, null, 1);
    const a = Buffer.from(expected);
    const b = Buffer.from(signature);
    return a.length === b.length && timingSafeEqual(a, b);
  }

  /** What Cloudinary actually stored (Admin API), or null if there is no such private image. */
  async resource(publicId: string): Promise<StoredImage | null> {
    try {
      const r = (await cloudinary.api.resource(publicId, { type: 'authenticated', resource_type: 'image', pages: true })) as StoredImage;
      return { bytes: r.bytes, format: r.format, type: r.type, pages: r.pages };
    } catch (err) {
      const status = (err as { error?: { http_code?: number } }).error?.http_code;
      if (status === 404) return null;
      throw err;
    }
  }

  /** Delete the file (and with it every URL ever signed for it). Never throws: the cleanup job retries. */
  async destroy(publicId: string): Promise<boolean> {
    try {
      const res = (await cloudinary.uploader.destroy(publicId, {
        type: 'authenticated',
        resource_type: 'image',
        invalidate: true,
      })) as { result?: string };
      return res.result === 'ok' || res.result === 'not found';
    } catch (err) {
      this.logger.warn(`destroy ${publicId} failed: ${(err as { message?: string }).message ?? err}`);
      return false;
    }
  }

  /**
   * The original PDF, for the worker to read its text layer. Cloudinary refuses to deliver PDFs
   * through the normal URL on new accounts (a security default), so this is the Admin API's
   * download link: signed with the API secret, valid for 10 minutes.
   */
  pdfUrl(publicId: string): string {
    return cloudinary.utils.private_download_url(publicId, 'pdf', {
      type: 'authenticated',
      resource_type: 'image',
      expires_at: Math.floor(Date.now() / 1000) + 600,
    });
  }

  /** Page `page` (1-based) of a PDF as a 2000 px PNG, for OCR. Cloudinary does the rendering. */
  pdfPageUrl(publicId: string, page: number): string {
    return cloudinary.url(publicId, {
      type: 'authenticated',
      sign_url: true,
      secure: true,
      format: 'png',
      transformation: [{ page, width: 2000, crop: 'limit' }],
    });
  }

  /** A 600 px square around the face on page 1 (centre if there is none: check `faces` after copying). */
  pdfFaceUrl(publicId: string): string {
    return cloudinary.url(publicId, {
      type: 'authenticated',
      sign_url: true,
      secure: true,
      format: 'jpg',
      transformation: [{ page: 1, width: 600, height: 600, crop: 'thumb', gravity: 'face', zoom: 0.75 }],
    });
  }

  /**
   * Cloudinary fetches `sourceUrl` itself and stores it as a new private image, with face
   * detection. Used to turn the face on a CV page into a photo the user may accept.
   */
  async copyFromUrl(sourceUrl: string, publicId: string): Promise<StoredImage & { faces: number[][] }> {
    const r = (await cloudinary.uploader.upload(sourceUrl, {
      public_id: publicId,
      type: 'authenticated',
      resource_type: 'image',
      faces: true,
    })) as StoredImage & { faces?: number[][] };
    return { bytes: r.bytes, format: r.format, type: r.type, faces: r.faces ?? [] };
  }

  /** A signed delivery URL. Changing any part of it (e.g. removing the blur) breaks the signature → 401. */
  deliveryUrl(publicId: string, variant: PhotoVariant): string {
    return cloudinary.url(publicId, {
      type: 'authenticated',
      sign_url: true,
      secure: true,
      transformation: TRANSFORMS[variant],
    });
  }
}

@Global()
@Module({ providers: [CloudinaryService], exports: [CloudinaryService] })
export class CloudinaryModule {}
