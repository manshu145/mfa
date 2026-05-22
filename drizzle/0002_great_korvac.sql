ALTER TABLE "invites" DROP CONSTRAINT "invites_org_email_key";--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "invites_pending_org_email_key" ON "invites" USING btree ("org_id","email") WHERE "invites"."status" = 'pending';--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "invites_org_id_idx" ON "invites" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "invites_status_idx" ON "invites" USING btree ("status");