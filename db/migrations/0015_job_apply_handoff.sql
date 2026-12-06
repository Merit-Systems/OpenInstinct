CREATE TABLE "job_apply_handoffs" (
	"workspace_id" text NOT NULL,
	"handoff_key" text NOT NULL,
	"scheduled_job_id" uuid NOT NULL,
	"outcome" text,
	"outcome_detail" text,
	"outcome_at" timestamp (3) with time zone,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "job_apply_handoffs_pkey" PRIMARY KEY("workspace_id","handoff_key"),
	CONSTRAINT "job_apply_handoffs_outcome_check" CHECK ("job_apply_handoffs"."outcome" IN ('submitted', 'failed', 'declined'))
);
--> statement-breakpoint
CREATE TABLE "job_apply_targets" (
	"workspace_id" text PRIMARY KEY NOT NULL,
	"created_by_user_id" text NOT NULL,
	"conversation_channel" text NOT NULL,
	"conversation_id" text NOT NULL,
	"reply_anchor_message_id" text,
	"resume_filename" text,
	"resume_byte_size" integer,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "job_apply_targets_conversation_channel_check" CHECK ("job_apply_targets"."conversation_channel" IN ('eve', 'linq')),
	CONSTRAINT "job_apply_targets_conversation_id_check" CHECK ("job_apply_targets"."conversation_id" <> '')
);
--> statement-breakpoint
ALTER TABLE "job_apply_handoffs" ADD CONSTRAINT "job_apply_handoffs_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "job_apply_targets" ADD CONSTRAINT "job_apply_targets_membership_fkey" FOREIGN KEY ("workspace_id","created_by_user_id") REFERENCES "public"."workspace_memberships"("workspace_id","user_id") ON DELETE cascade ON UPDATE no action;