DROP INDEX "profiles_discover_idx";--> statement-breakpoint
CREATE INDEX "profiles_objectives_idx" ON "profiles" USING gin ("objectives");--> statement-breakpoint
CREATE INDEX "profiles_discover_idx" ON "profiles" USING btree ("gender","created_at" DESC NULLS LAST,"user_id" DESC NULLS LAST) WHERE "profiles"."completion" >= 60 AND "profiles"."hidden_at" IS NULL AND "profiles"."paused_at" IS NULL;--> statement-breakpoint
ALTER TABLE "profiles" DROP COLUMN "objective";--> statement-breakpoint
ALTER TABLE "profiles" ADD CONSTRAINT "profiles_objectives" CHECK (cardinality("profiles"."objectives") <= 3);