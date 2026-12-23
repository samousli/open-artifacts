CREATE TABLE "artifact_datasets" (
	"artifact_id" uuid NOT NULL,
	"name" text NOT NULL,
	"data" jsonb NOT NULL,
	"size_bytes" integer NOT NULL,
	"updated_by_type" "owner_type" NOT NULL,
	"updated_by_id" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "artifact_datasets_artifact_id_name_pk" PRIMARY KEY("artifact_id","name")
);
--> statement-breakpoint
ALTER TABLE "artifact_datasets" ADD CONSTRAINT "artifact_datasets_artifact_id_artifacts_id_fk" FOREIGN KEY ("artifact_id") REFERENCES "public"."artifacts"("id") ON DELETE cascade ON UPDATE no action;