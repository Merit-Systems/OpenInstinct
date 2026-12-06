import { createHash, randomUUID } from "node:crypto";
import { get, put } from "@vercel/blob";
import { and, eq, inArray, isNull, ne, or } from "drizzle-orm";
import type { AccessScope } from "@shared/identity/access-scope";
import { env } from "@shared/environment";
import { computeNextRun } from "@shared/schedules/timing";
import { db, jobApplyHandoffs, jobApplyTargets, scheduledAgentJobs } from "@db";
import { ensureScope } from "./scope";

export const maximumResumeBytes = 5 * 1024 * 1024;

type JobApplyTarget = typeof jobApplyTargets.$inferSelect;

export async function linkJobApplyTarget(
  scope: AccessScope,
  conversation: Pick<
    JobApplyTarget,
    "conversationChannel" | "conversationId" | "replyAnchorMessageId"
  >
) {
  await ensureScope(scope);
  const updatedAt = new Date();
  await db
    .insert(jobApplyTargets)
    .values({
      ...conversation,
      createdByUserId: scope.userId,
      updatedAt,
      workspaceId: scope.workspaceId,
    })
    .onConflictDoUpdate({
      set: { ...conversation, createdByUserId: scope.userId, updatedAt },
      target: jobApplyTargets.workspaceId,
    });
}

export async function unlinkJobApplyTarget(scope: AccessScope) {
  const rows = await db
    .delete(jobApplyTargets)
    .where(
      and(
        eq(jobApplyTargets.workspaceId, scope.workspaceId),
        eq(jobApplyTargets.createdByUserId, scope.userId)
      )
    )
    .returning({ workspaceId: jobApplyTargets.workspaceId });
  return rows.length > 0;
}

// The handoff token is one installation-wide secret, so it can only address an
// installation with exactly one linked conversation.
export async function readSoleJobApplyTarget() {
  const rows = await db.select().from(jobApplyTargets).limit(2);
  const [target] = rows;
  if (!target) return { status: "unlinked" as const };
  if (rows.length > 1) return { status: "ambiguous" as const };
  return { status: "linked" as const, target };
}

export async function createJobApplyHandoff(
  target: JobApplyTarget,
  input: { readonly handoffKey: string; readonly prompt: string },
  now = new Date()
) {
  const timing = {
    at: new Date(now.getTime() + 1000).toISOString(),
    kind: "once" as const,
  };
  const nextRunAt = computeNextRun(timing, now);
  if (!nextRunAt) throw new Error("The application could not be scheduled.");
  const scheduledJobId = randomUUID();
  const created = await db.transaction(async (transaction) => {
    const claimed = await transaction
      .insert(jobApplyHandoffs)
      .values({
        createdAt: now,
        handoffKey: input.handoffKey,
        scheduledJobId,
        workspaceId: target.workspaceId,
      })
      .onConflictDoNothing({
        target: [jobApplyHandoffs.workspaceId, jobApplyHandoffs.handoffKey],
      })
      .returning({ scheduledJobId: jobApplyHandoffs.scheduledJobId });
    if (claimed.length === 0) return false;
    await transaction.insert(scheduledAgentJobs).values({
      conversationChannel: target.conversationChannel,
      conversationId: target.conversationId,
      createdAt: now,
      createdByUserId: target.createdByUserId,
      id: scheduledJobId,
      missedRunPolicy: "run_latest",
      nextRunAt,
      prompt: input.prompt,
      replyAnchorMessageId: target.replyAnchorMessageId,
      status: "active",
      timing,
      updatedAt: now,
      workspaceId: target.workspaceId,
    });
    return true;
  });
  if (created) return { created: true, scheduleId: scheduledJobId };
  const existing = await db
    .select({ scheduledJobId: jobApplyHandoffs.scheduledJobId })
    .from(jobApplyHandoffs)
    .where(
      and(
        eq(jobApplyHandoffs.workspaceId, target.workspaceId),
        eq(jobApplyHandoffs.handoffKey, input.handoffKey)
      )
    )
    .limit(1);
  const scheduleId = existing[0]?.scheduledJobId;
  if (!scheduleId) throw new Error("The application handoff was not stored.");
  return { created: false, scheduleId };
}

export const jobApplyOutcomes = jobApplyHandoffs.outcome.enumValues;

// Records how the application run by one scheduled job ended. A submitted
// application stays submitted: a later report cannot take it back.
export async function reportJobApplyOutcome(
  job: { readonly scheduledJobId: string; readonly workspaceId: string },
  input: {
    readonly detail: string;
    readonly outcome: (typeof jobApplyOutcomes)[number];
  },
  now = new Date()
) {
  const rows = await db
    .update(jobApplyHandoffs)
    .set({
      outcome: input.outcome,
      outcomeAt: now,
      outcomeDetail: input.detail,
    })
    .where(
      and(
        eq(jobApplyHandoffs.workspaceId, job.workspaceId),
        eq(jobApplyHandoffs.scheduledJobId, job.scheduledJobId),
        or(
          isNull(jobApplyHandoffs.outcome),
          ne(jobApplyHandoffs.outcome, "submitted")
        )
      )
    )
    .returning({ handoffKey: jobApplyHandoffs.handoffKey });
  return rows.length > 0;
}

export async function readJobApplyOutcomes(
  target: JobApplyTarget,
  handoffKeys: readonly string[]
) {
  const rows = await db
    .select({
      detail: jobApplyHandoffs.outcomeDetail,
      key: jobApplyHandoffs.handoffKey,
      outcome: jobApplyHandoffs.outcome,
      outcomeAt: jobApplyHandoffs.outcomeAt,
    })
    .from(jobApplyHandoffs)
    .where(
      and(
        eq(jobApplyHandoffs.workspaceId, target.workspaceId),
        inArray(jobApplyHandoffs.handoffKey, [...handoffKeys])
      )
    );
  return rows.map(({ detail, key, outcome, outcomeAt }) => ({
    at: outcomeAt?.toISOString() ?? null,
    detail,
    key,
    outcome,
  }));
}

export function resumeStorageConfigured() {
  return Boolean(env.BLOB_STORE_ID ?? env.BLOB_READ_WRITE_TOKEN);
}

export async function saveResume(
  target: JobApplyTarget,
  input: { readonly bytes: Uint8Array; readonly filename: string }
) {
  await put(resumePathname(target.workspaceId), Buffer.from(input.bytes), {
    access: "private",
    addRandomSuffix: false,
    allowOverwrite: true,
    contentType: "application/pdf",
    maximumSizeInBytes: maximumResumeBytes,
  });
  await db
    .update(jobApplyTargets)
    .set({
      resumeByteSize: input.bytes.byteLength,
      resumeFilename: input.filename,
      updatedAt: new Date(),
    })
    .where(eq(jobApplyTargets.workspaceId, target.workspaceId));
}

export async function readResume(scope: AccessScope, signal?: AbortSignal) {
  const rows = await db
    .select({
      resumeByteSize: jobApplyTargets.resumeByteSize,
      resumeFilename: jobApplyTargets.resumeFilename,
    })
    .from(jobApplyTargets)
    .where(
      and(
        eq(jobApplyTargets.workspaceId, scope.workspaceId),
        eq(jobApplyTargets.createdByUserId, scope.userId)
      )
    )
    .limit(1);
  const filename = rows[0]?.resumeFilename;
  const byteSize = rows[0]?.resumeByteSize;
  if (!filename || !byteSize || !resumeStorageConfigured()) return undefined;
  const result = await get(resumePathname(scope.workspaceId), {
    abortSignal: signal,
    access: "private",
    useCache: false,
  });
  if (result?.statusCode !== 200 || result.blob.size !== byteSize) {
    return undefined;
  }
  return {
    bytes: new Uint8Array(await new Response(result.stream).arrayBuffer()),
    filename,
  };
}

function resumePathname(workspaceId: string) {
  const workspaceKey = createHash("sha256")
    .update(workspaceId)
    .digest("hex")
    .slice(0, 32);
  return `job-applications/${workspaceKey}/resume.pdf`;
}
