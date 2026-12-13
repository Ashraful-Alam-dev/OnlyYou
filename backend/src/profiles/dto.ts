import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import { DIVISIONS } from '../common/bangladesh';
import { gender, hideCampus, locationPriority, locationScope, objective, visibility } from '../db/schema';

/** Text inputs: trimmed; an empty box means "clear this field" (null). */
const textOrNull = ({ value }: { value: unknown }) => {
  if (typeof value !== 'string') return value;
  const v = value.trim();
  return v === '' ? null : v;
};
const phoneOrNull = ({ value }: { value: unknown }) => {
  if (typeof value !== 'string') return value;
  const v = value.replace(/[\s-]/g, '');
  return v === '' ? null : v;
};
/** WhatsApp: digits with an optional +; a Bangladeshi 01XXXXXXXXX becomes +8801XXXXXXXXX. */
const whatsappOrNull = ({ value }: { value: unknown }) => {
  if (typeof value !== 'string') return value;
  const v = value.replace(/[\s()-]/g, '');
  if (v === '') return null;
  return /^01[3-9]\d{8}$/.test(v) ? `+880${v.slice(1)}` : v;
};
/** A username: drop a leading @ and a pasted profile link (instagram.com/name → name). */
const handleOrNull = ({ value }: { value: unknown }) => {
  if (typeof value !== 'string') return value;
  let v = value.trim();
  const link = v.match(/^(?:https?:\/\/)?(?:www\.)?[a-z.]+\.(?:com|me)\/(?:add\/)?([^/?#]+)\/?/i);
  if (link) v = link[1];
  v = v.replace(/^@/, '');
  return v === '' ? null : v;
};
/** Trim each hobby, drop blanks and case-insensitive duplicates ("Football" = "football"). */
const hobbyList = ({ value }: { value: unknown }) => {
  if (!Array.isArray(value)) return value;
  const seen = new Set<string>();
  const out: unknown[] = [];
  for (const h of value) {
    if (typeof h !== 'string') {
      out.push(h);
      continue;
    }
    const t = h.trim().replace(/\s+/g, ' ');
    if (t && !seen.has(t.toLowerCase())) {
      seen.add(t.toLowerCase());
      out.push(t);
    }
  }
  return out;
};

/** Field may be left out, but not set to null (the column is NOT NULL). */
const Given = () => ValidateIf((_o, v) => v !== undefined);

/**
 * PATCH /me/profile. Every field is optional: send only what changed. `null` (or "") clears a
 * nullable field. Date of birth and university are not editable (they decide 18+ and who may join).
 */
export class UpdateProfileDto {
  @Given()
  @Transform(textOrNull)
  @IsString({ message: 'name must be 2 to 60 characters' })
  @Length(2, 60, { message: 'name must be 2 to 60 characters' })
  name?: string;

  @IsOptional()
  @IsIn(gender.enumValues, { message: 'gender must be one of man, woman, nonbinary, prefer_not' })
  gender?: (typeof gender.enumValues)[number] | null;

  @IsOptional()
  @Transform(phoneOrNull)
  @Matches(/^01[3-9]\d{8}$/, { message: 'phone must look like 01712345678' })
  phone?: string | null;

  @IsOptional()
  @Transform(whatsappOrNull)
  @Matches(/^\+?\d{10,15}$/, { message: 'whatsapp must be a phone number like +8801712345678' })
  whatsapp?: string | null;

  @IsOptional()
  @Transform(handleOrNull)
  @Matches(/^[A-Za-z0-9._]{1,30}$/, { message: 'instagram must be a username: letters, numbers, . and _' })
  instagram?: string | null;

  @IsOptional()
  @Transform(handleOrNull)
  @Matches(/^[A-Za-z][A-Za-z0-9_]{4,31}$/, { message: 'telegram must be a username of 5 to 32 letters, numbers and _' })
  telegram?: string | null;

  @IsOptional()
  @Transform(handleOrNull)
  @Matches(/^[A-Za-z][A-Za-z0-9._-]{2,14}$/, { message: 'snapchat must be a username of 3 to 15 characters' })
  snapchat?: string | null;

  @IsOptional()
  @Transform(textOrNull)
  @IsString()
  @MaxLength(80, { message: 'department must be at most 80 characters' })
  department?: string | null;

  @IsOptional()
  @Transform(textOrNull)
  @Matches(/^\d{4}-\d{2}$/, { message: 'session must look like 2021-22' })
  session?: string | null;

  @IsOptional()
  @IsIn(DIVISIONS, { message: 'division must be one of the 8 divisions' })
  division?: (typeof DIVISIONS)[number] | null;

  @IsOptional()
  @Transform(textOrNull)
  @IsString()
  @MaxLength(40)
  district?: string | null;

  @IsOptional()
  @Transform(textOrNull)
  @IsString()
  @MaxLength(120, { message: 'area must be at most 120 characters' })
  area?: string | null;

  @IsOptional()
  @Transform(textOrNull)
  @IsString()
  @MaxLength(80, { message: 'profession must be at most 80 characters' })
  profession?: string | null;

  @IsOptional()
  @Transform(textOrNull)
  @IsString()
  @MaxLength(500, { message: 'bio must be at most 500 characters' })
  bio?: string | null;

  @Given()
  @Transform(hobbyList)
  @IsArray({ message: 'hobbies must be a list' })
  @ArrayMaxSize(15, { message: 'hobbies can have at most 15 items' })
  @IsString({ each: true })
  @Length(1, 30, { each: true, message: 'each hobby must be 1 to 30 characters' })
  hobbies?: string[];

  @IsOptional()
  @Transform(textOrNull)
  @IsString()
  @MaxLength(500, { message: 'lifeThoughts must be at most 500 characters' })
  lifeThoughts?: string | null;

  /** Optional, zero to three (D-030). */
  @Given()
  @IsArray({ message: 'objectives must be a list' })
  @ArrayUnique()
  @ArrayMaxSize(3)
  @IsIn(objective.enumValues, { each: true, message: 'objectives must only contain long_term, casual, blind_date' })
  objectives?: (typeof objective.enumValues)[number][];

  @Given()
  @IsArray({ message: 'interestedIn must be a list' })
  @ArrayMinSize(1, { message: "interestedIn needs at least one choice: pick who you're interested in" })
  @ArrayUnique()
  @ArrayMaxSize(4)
  @IsIn(gender.enumValues, { each: true, message: 'interestedIn must only contain man, woman, nonbinary, prefer_not' })
  interestedIn?: (typeof gender.enumValues)[number][];

  @Given()
  @IsInt({ message: 'ageMin must be a whole number' })
  @Min(18, { message: 'ageMin must be at least 18' })
  @Max(60, { message: 'ageMin must be at most 60' })
  ageMin?: number;

  @Given()
  @IsInt({ message: 'ageMax must be a whole number' })
  @Min(18, { message: 'ageMax must be at least 18' })
  @Max(60, { message: 'ageMax must be at most 60' })
  ageMax?: number;

  @IsOptional()
  @Transform(textOrNull)
  @IsString()
  @MaxLength(500, { message: 'partnerPreferences must be at most 500 characters' })
  partnerPreferences?: string | null;

  @Given()
  @IsIn(locationScope.enumValues, { message: 'locationScope must be anywhere, same_division, same_district or same_university' })
  locationScope?: (typeof locationScope.enumValues)[number];

  @Given()
  @IsIn(locationPriority.enumValues, { message: 'locationPriority must be must or high' })
  locationPriority?: (typeof locationPriority.enumValues)[number];
}

/** PATCH /me/settings: privacy and visibility. */
export class UpdateSettingsDto {
  @Given()
  @IsIn(visibility.enumValues, { message: 'phoneVisibility must be only_me, matches or everyone' })
  phoneVisibility?: (typeof visibility.enumValues)[number];

  @Given()
  @IsIn(visibility.enumValues, { message: 'emailVisibility must be only_me, matches or everyone' })
  emailVisibility?: (typeof visibility.enumValues)[number];

  /** Matches always see contacts; this decides only whether everyone else does too. */
  @Given()
  @IsIn(visibility.enumValues, { message: 'socialVisibility must be only_me, matches or everyone' })
  socialVisibility?: (typeof visibility.enumValues)[number];

  @Given()
  @IsIn(visibility.enumValues, { message: 'areaVisibility must be only_me, matches or everyone' })
  areaVisibility?: (typeof visibility.enumValues)[number];

  /** Ghost mode: hidden from lists and search; chats stay. */
  @Given()
  @IsBoolean({ message: 'paused must be true or false' })
  paused?: boolean;

  @Given()
  @IsIn(hideCampus.enumValues, { message: 'hideCampus must be off, my_department or my_university' })
  hideCampus?: (typeof hideCampus.enumValues)[number];
}

export class SignUploadDto {
  /** A profile photo, or a CV to read for autofill. */
  @IsIn(['photo', 'pdf'], { message: 'kind must be photo or pdf' })
  kind: 'photo' | 'pdf';
}

export class ConfirmUploadDto {
  @IsString()
  @MaxLength(200)
  publicId: string;

  /** Cloudinary sends a number; accept either. */
  @Transform(({ value }) => (typeof value === 'number' ? String(value) : value))
  @Matches(/^\d{1,20}$/, { message: 'version must be a number' })
  version: string;

  @IsString()
  @Matches(/^[0-9a-f]{40,64}$/, { message: 'signature must be a hex string' })
  signature: string;
}

export class ReorderPhotosDto {
  @IsArray()
  @ArrayMaxSize(5)
  @ArrayUnique()
  @IsUUID('all', { each: true, message: 'ids must be photo ids' })
  ids: string[];
}
