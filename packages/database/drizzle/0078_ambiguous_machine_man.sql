CREATE TABLE "affinity_anchors" (
	"id" serial PRIMARY KEY NOT NULL,
	"affinity_id" integer NOT NULL,
	"bot_id" uuid NOT NULL,
	"telegram_id" bigint NOT NULL,
	"kind" text NOT NULL,
	"content" text NOT NULL,
	"is_pinned" boolean DEFAULT false NOT NULL,
	"origin" text NOT NULL,
	"source_chat_id" bigint,
	"source_message_ids" json DEFAULT '[]'::json NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "affinity_anchors_kind_check" CHECK ("affinity_anchors"."kind" in ('milestone', 'impression')),
	CONSTRAINT "affinity_anchors_origin_check" CHECK ("affinity_anchors"."origin" in ('consolidator', 'manual'))
);
--> statement-breakpoint
CREATE TABLE "affinity_events" (
	"id" serial PRIMARY KEY NOT NULL,
	"affinity_id" integer NOT NULL,
	"bot_id" uuid NOT NULL,
	"telegram_id" bigint NOT NULL,
	"scope_chat_id" bigint,
	"origin" text NOT NULL,
	"delta" integer NOT NULL,
	"requested_delta" integer,
	"score_before" integer NOT NULL,
	"score_after" integer NOT NULL,
	"state_transition" text,
	"reason" text NOT NULL,
	"source_chat_id" bigint,
	"source_message_ids" json DEFAULT '[]'::json NOT NULL,
	"operator_note" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "affinity_events_origin_check" CHECK ("affinity_events"."origin" in ('consolidator', 'manual', 'decay', 'soothe', 'system'))
);
--> statement-breakpoint
CREATE TABLE "user_affinities" (
	"id" serial PRIMARY KEY NOT NULL,
	"bot_id" uuid NOT NULL,
	"telegram_id" bigint NOT NULL,
	"scope_chat_id" bigint,
	"score" integer DEFAULT 0 NOT NULL,
	"base_floor" integer,
	"is_locked" boolean DEFAULT false NOT NULL,
	"decay_exempt" boolean DEFAULT false NOT NULL,
	"transient_state" text DEFAULT 'normal' NOT NULL,
	"sulking_reason" text,
	"sulking_expires_at" timestamp,
	"last_interacted_at" timestamp,
	"last_decayed_at" timestamp,
	"last_card_generated_at" timestamp,
	"cached_card_text" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "user_affinities_score_check" CHECK ("user_affinities"."score" >= -100 AND "user_affinities"."score" <= 100),
	CONSTRAINT "user_affinities_transient_state_check" CHECK ("user_affinities"."transient_state" in ('normal', 'sulking'))
);
--> statement-breakpoint
ALTER TABLE "affinity_anchors" ADD CONSTRAINT "affinity_anchors_affinity_id_user_affinities_id_fk" FOREIGN KEY ("affinity_id") REFERENCES "public"."user_affinities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "affinity_anchors" ADD CONSTRAINT "affinity_anchors_bot_id_bots_id_fk" FOREIGN KEY ("bot_id") REFERENCES "public"."bots"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "affinity_events" ADD CONSTRAINT "affinity_events_affinity_id_user_affinities_id_fk" FOREIGN KEY ("affinity_id") REFERENCES "public"."user_affinities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "affinity_events" ADD CONSTRAINT "affinity_events_bot_id_bots_id_fk" FOREIGN KEY ("bot_id") REFERENCES "public"."bots"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_affinities" ADD CONSTRAINT "user_affinities_bot_id_bots_id_fk" FOREIGN KEY ("bot_id") REFERENCES "public"."bots"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "affinity_anchors_affinity_idx" ON "affinity_anchors" USING btree ("affinity_id","kind","created_at");--> statement-breakpoint
CREATE INDEX "affinity_anchors_bot_user_idx" ON "affinity_anchors" USING btree ("bot_id","telegram_id");--> statement-breakpoint
CREATE INDEX "affinity_events_affinity_created_idx" ON "affinity_events" USING btree ("affinity_id","created_at");--> statement-breakpoint
CREATE INDEX "affinity_events_bot_user_created_idx" ON "affinity_events" USING btree ("bot_id","telegram_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "user_affinities_global_unique_idx" ON "user_affinities" USING btree ("bot_id","telegram_id") WHERE "user_affinities"."scope_chat_id" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "user_affinities_scoped_unique_idx" ON "user_affinities" USING btree ("bot_id","telegram_id","scope_chat_id") WHERE "user_affinities"."scope_chat_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "user_affinities_bot_user_idx" ON "user_affinities" USING btree ("bot_id","telegram_id");