import { Transform } from 'class-transformer';
import { IsEmail, IsOptional, IsString, Length, Matches, MaxLength, MinLength } from 'class-validator';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const email = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim().toLowerCase() : value;
/** "" from an empty optional input means "not given". */
const blankToUndefined = ({ value }: { value: unknown }) => {
  if (typeof value !== 'string') return value;
  const v = value.replace(/[\s-]/g, '');
  return v === '' ? undefined : v;
};

class EmailField {
  @Transform(email)
  @IsEmail({}, { message: 'email must be a valid email address' })
  @MaxLength(254)
  email: string;
}


export class SignupDto extends EmailField {
  @Transform(trim)
  @IsString()
  @Length(2, 60, { message: 'name must be 2 to 60 characters' })
  name: string;

  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'dob must be a date like 2003-04-21' })
  dob: string;

  @IsOptional()
  @Transform(blankToUndefined)
  @Matches(/^01[3-9]\d{8}$/, { message: 'phone must look like 01712345678' })
  phone?: string;

  @IsString()
  @MinLength(8, { message: 'password must be at least 8 characters' })
  @MaxLength(128)
  password: string;
}

export class VerifyEmailDto extends EmailField {
  @Matches(/^\d{6}$/, { message: 'code must be 6 digits' })
  code: string;
}

export class ResendOtpDto extends EmailField {}

export class LoginDto extends EmailField {
  @IsString()
  @MinLength(1)
  @MaxLength(128)
  password: string;
}

export class ForgotDto extends EmailField {}

export class ResetDto extends VerifyEmailDto {
  @IsString()
  @MinLength(8, { message: 'password must be at least 8 characters' })
  @MaxLength(128)
  password: string;
}

export class UniversityRequestDto extends EmailField {
  @Transform(trim)
  @IsString()
  @Length(3, 120, { message: 'universityName must be 3 to 120 characters' })
  universityName: string;
}
