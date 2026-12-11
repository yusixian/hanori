CREATE TABLE "affinity_cgs" (
	"id" serial PRIMARY KEY NOT NULL,
	"affinity_id" integer NOT NULL,
	"bot_id" uuid NOT NULL,
	"telegram_id" bigint NOT NULL,
	"milestone_key" text NOT NULL,
	"status" text DEFAULT 'unlocked' NOT NULL,
	"telegram_file_id" text,
	"image_path" text,
	"caption" text,
	"prompt_summary" text,
	"error_message" text,
	"unlocked_at" timestamp DEFAULT now() NOT NULL,
	"generated_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "affinity_cgs_status_check" CHECK ("affinity_cgs"."status" in ('unlocked', 'generating', 'ready', 'failed'))
);
--> statement-breakpoint
ALTER TABLE "user_affinities" ADD COLUMN "overflow_points" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "affinity_cgs" ADD CONSTRAINT "affinity_cgs_affinity_id_user_affinities_id_fk" FOREIGN KEY ("affinity_id") REFERENCES "public"."user_affinities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "affinity_cgs" ADD CONSTRAINT "affinity_cgs_bot_id_bots_id_fk" FOREIGN KEY ("bot_id") REFERENCES "public"."bots"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "affinity_cgs_affinity_milestone_idx" ON "affinity_cgs" USING btree ("affinity_id","milestone_key");--> statement-breakpoint
CREATE INDEX "affinity_cgs_bot_user_idx" ON "affinity_cgs" USING btree ("bot_id","telegram_id");