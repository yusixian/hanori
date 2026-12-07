CREATE TABLE "map_places_cache" (
	"cache_key" text PRIMARY KEY NOT NULL,
	"provider" text NOT NULL,
	"tier" text NOT NULL,
	"payload" jsonb NOT NULL,
	"expires_at" timestamp NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "map_places_usage" (
	"bot_id" uuid NOT NULL,
	"month_key" text NOT NULL,
	"tier" text NOT NULL,
	"count" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "map_places_usage_bot_id_month_key_tier_pk" PRIMARY KEY("bot_id","month_key","tier")
);
--> statement-breakpoint
ALTER TABLE "map_places_usage" ADD CONSTRAINT "map_places_usage_bot_id_bots_id_fk" FOREIGN KEY ("bot_id") REFERENCES "public"."bots"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "map_places_cache_expires_idx" ON "map_places_cache" USING btree ("expires_at");