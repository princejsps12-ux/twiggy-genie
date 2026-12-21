ALTER TABLE "chat_threads" ADD COLUMN "pending_checkout" jsonb;--> statement-breakpoint
ALTER TABLE "chat_threads" ADD COLUMN "lease_id" uuid;--> statement-breakpoint
ALTER TABLE "chat_threads" ADD COLUMN "lease_until" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "chat_threads_owner_created_idx" ON "chat_threads" USING btree ("user_id","created_at");