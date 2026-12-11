import 'reflect-metadata'; // class-transformer reads decorator metadata
import { plainToInstance } from 'class-transformer';
import {
  IsEmail,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUrl,
  Matches,
  Max,
  Min,
  MinLength,
  validateSync,
} from 'class-validator';

// Every env var the api and worker need. If one is missing or invalid, the app won't start.
export class Env {
  // --- PostgreSQL ---
  @Matches(/^postgres(ql)?:\/\//, {
    message: 'DATABASE_URL must start with postgresql://',
  })
  DATABASE_URL: string;

  @IsOptional()
  @Matches(/^postgres(ql)?:\/\//, {
    message: 'TEST_DATABASE_URL must start with postgresql://',
  })
  TEST_DATABASE_URL?: string;

  // --- Redis ---
  @Matches(/^rediss?:\/\//, {
    message: 'REDIS_URL must start with redis:// or rediss://',
  })
  REDIS_URL: string;

  /** Every OnlyYou key starts with "<prefix>:" (Redis is shared with FeePay, D-003). */
  @Matches(/^[a-z0-9-]+$/, { message: 'REDIS_PREFIX: lowercase letters, digits, dashes' })
  REDIS_PREFIX: string;

  @IsOptional()
  @IsString()
  TEST_REDIS_PREFIX?: string;

  // --- Auth ---
  @IsString()
  @MinLength(32, { message: 'JWT_ACCESS_SECRET must be at least 32 characters' })
  JWT_ACCESS_SECRET: string;

  @IsInt()
  @Min(60)
  ACCESS_TOKEN_TTL_SECONDS: number;

  @IsInt()
  @Min(1)
  @Max(30)
  REFRESH_TOKEN_TTL_DAYS: number;

  @IsInt()
  @Min(1)
  @Max(60)
  OTP_TTL_MINUTES: number;

  /** Comma-separated domains, compared with the part after "@" (D-006). */
  @Matches(/^[a-z0-9.-]+(,[a-z0-9.-]+)*$/, {
    message: 'ALLOWED_EMAIL_DOMAINS: e.g. sust.edu,student.sust.edu',
  })
  ALLOWED_EMAIL_DOMAINS: string;

  @IsInt()
  @Min(18)
  MIN_AGE: number;

  // --- Cloudinary ---
  @IsString()
  @IsNotEmpty()
  CLOUDINARY_CLOUD_NAME: string;

  @IsString()
  @IsNotEmpty()
  CLOUDINARY_API_KEY: string;

  @IsString()
  @IsNotEmpty()
  CLOUDINARY_API_SECRET: string;

  @Matches(/^[a-z0-9_-]+$/, { message: 'CLOUDINARY_FOLDER: e.g. onlyyou' })
  CLOUDINARY_FOLDER: string;

  // --- Email (Brevo) ---
  @IsString()
  @Matches(/^xkeysib-/, { message: 'BREVO_API_KEY must start with xkeysib-' })
  BREVO_API_KEY: string;

  @IsEmail()
  BREVO_SENDER_EMAIL: string;

  @IsString()
  @IsNotEmpty()
  BREVO_SENDER_NAME: string;

  // --- Embeddings ---
  @IsIn(['transformers', 'gemini'])
  EMBEDDING_PROVIDER: string;

  @IsString()
  @IsNotEmpty()
  TRANSFORMER_MODEL: string;

  @IsIn([384])
  EMBEDDING_DIMS: number;

  @IsString()
  @IsNotEmpty()
  MODEL_CACHE_DIR: string;

  @IsOptional()
  @IsString()
  GEMINI_API_KEY?: string;

  // --- OCR ---
  @Matches(/^[a-z]{3}(\+[a-z]{3})*$/, { message: 'OCR_LANGS: e.g. eng+ben' })
  OCR_LANGS: string;

  @IsInt()
  @Min(1)
  @Max(10)
  OCR_MAX_PAGES: number;

  // --- Apps ---
  @IsInt()
  @Min(1)
  @Max(65535)
  API_PORT: number;

  @IsUrl({ require_tld: false })
  WEB_ORIGIN: string;

  @IsIn(['Asia/Dhaka'])
  APP_TIMEZONE: string;
}

/** Used by ConfigModule.forRoot({ validate }). Throws one error listing every problem. */
export function validateEnv(raw: Record<string, unknown>): Env {
  // Empty values (KEY=) count as missing, so optional keys can stay blank in .env.
  const cleaned = Object.fromEntries(
    Object.entries(raw).filter(([, v]) => v !== ''),
  );
  const env = plainToInstance(Env, cleaned, { enableImplicitConversion: true });
  const errors = validateSync(env, { skipMissingProperties: false });

  if (errors.length > 0) {
    const lines = errors.flatMap((e) =>
      Object.values(e.constraints ?? { invalid: `${e.property} is invalid` }),
    );
    throw new Error(`Invalid environment:\n- ${lines.join('\n- ')}`);
  }
  return env;
}
