ALTER TABLE "profiles" ADD COLUMN "whatsapp" text;--> statement-breakpoint
ALTER TABLE "profiles" ADD COLUMN "instagram" text;--> statement-breakpoint
ALTER TABLE "profiles" ADD COLUMN "telegram" text;--> statement-breakpoint
ALTER TABLE "profiles" ADD COLUMN "snapchat" text;--> statement-breakpoint
ALTER TABLE "profiles" ADD COLUMN "social_visibility" "visibility" DEFAULT 'matches' NOT NULL;--> statement-breakpoint
ALTER TABLE "profiles" ADD CONSTRAINT "profiles_whatsapp" CHECK ("profiles"."whatsapp" IS NULL OR "profiles"."whatsapp" ~ '^[+]?[0-9]{10,15}$');--> statement-breakpoint
ALTER TABLE "profiles" ADD CONSTRAINT "profiles_instagram" CHECK ("profiles"."instagram" IS NULL OR "profiles"."instagram" ~ '^[A-Za-z0-9._]{1,30}$');--> statement-breakpoint
ALTER TABLE "profiles" ADD CONSTRAINT "profiles_telegram" CHECK ("profiles"."telegram" IS NULL OR "profiles"."telegram" ~ '^[A-Za-z][A-Za-z0-9_]{4,31}$');--> statement-breakpoint
ALTER TABLE "profiles" ADD CONSTRAINT "profiles_snapchat" CHECK ("profiles"."snapchat" IS NULL OR "profiles"."snapchat" ~ '^[A-Za-z][A-Za-z0-9._-]{2,14}$');