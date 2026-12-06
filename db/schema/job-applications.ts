import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import { workspaceMemberships, workspaces } from "./workspaces";

// The conversation that receives job applications handed off by the user's
// job-watch bot. One row per workspace; linking again replaces it.
export const jobApplyTargets = pgTable(
  "job_apply_targets",
  {
    workspaceId: text("workspace_id").primaryKey(),
    createdByUserId: text("created_by_user_id").notNull(),
    conversationChannel: text("conversation_channel", {
      enum: ["eve", "linq"],
    }).notNull(),
    conversationId: text("conversation_id").notNull(),
    replyAnchorMessageId: text("reply_anchor_message_id"),
    resumeFilename: text("resume_filename"),
    resumeByteSize: integer("resume_byte_size"),
    updatedAt: timestamp("updated_at", {
      mode: "date",
      precision: 3,
      withTimezone: true,
    })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    foreignKey({
      name: "job_apply_targets_membership_fkey",
      columns: [table.workspaceId, table.createdByUserId],
      foreignColumns: [
        workspaceMemberships.workspaceId,
        workspaceMemberships.userId,
      ],
    }).onDelete("cascade"),
    check(
      "job_apply_targets_conversation_channel_check",
      sql`${table.conversationChannel} IN ('eve', 'linq')`
    ),
    check(
      "job_apply_targets_conversation_id_check",
      sql`${table.conversationId} <> ''`
    ),
  ]
);

// One row per posting the bot has handed off, so a retried request never
// starts a second application for the same posting. Rows outlive unlinking.
// The outcome is null until the application's own task reports how it ended;
// the bot reads it to fall back to the user when the application failed.
export const jobApplyHandoffs = pgTable(
  "job_apply_handoffs",
  {
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    handoffKey: text("handoff_key").notNull(),
    scheduledJobId: uuid("scheduled_job_id").notNull(),
    outcome: text("outcome", { enum: ["submitted", "failed", "declined"] }),
    outcomeDetail: text("outcome_detail"),
    outcomeAt: timestamp("outcome_at", {
      mode: "date",
      precision: 3,
      withTimezone: true,
    }),
    createdAt: timestamp("created_at", {
      mode: "date",
      precision: 3,
      withTimezone: true,
    })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    primaryKey({
      columns: [table.workspaceId, table.handoffKey],
      name: "job_apply_handoffs_pkey",
    }),
    check(
      "job_apply_handoffs_outcome_check",
      sql`${table.outcome} IN ('submitted', 'failed', 'declined')`
    ),
  ]
);
