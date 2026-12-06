import { defineDynamic, defineTool } from "eve/tools";
import { z } from "zod";
import { resolveModeValue } from "@agent/lib/mode";
import { scheduleOwner, scheduleReplyAnchor } from "@agent/lib/schedules/tools";
import {
  jobApplyOutcomes,
  linkJobApplyTarget,
  reportJobApplyOutcome,
  unlinkJobApplyTarget,
} from "@db/services/job-applications";

const handoffRunSchema = z.object({
  scheduleId: z.uuid(),
  workspaceId: z.string().min(1),
});

export const linkJobApplications = defineTool({
  description:
    "Make this conversation the place where the user's own job-watch bot hands off job applications. After linking, each handed-off posting starts a background application here that fills the form and asks for approval before submitting. Use only when the user asks to link, connect, or move their job bot or job applications to this conversation. Linking replaces any earlier linked conversation and involves no secret; the handoff token is configured on the deployment, never in chat.",
  inputSchema: z.object({}),
  async execute(_input, context) {
    const owner = scheduleOwner(context);
    await linkJobApplyTarget(owner.scope, {
      ...owner.conversation,
      replyAnchorMessageId: scheduleReplyAnchor(context) ?? null,
    });
    return { linked: true };
  },
});

export const unlinkJobApplications = defineTool({
  description:
    "Stop accepting job applications from the user's job-watch bot. Applications already started keep running; pause or delete them with the schedule tools.",
  inputSchema: z.object({}),
  async execute(_input, context) {
    return {
      unlinked: await unlinkJobApplyTarget(scheduleOwner(context).scope),
    };
  },
});

// The run can only report on the application it was started for: the handoff
// is found by this run's own schedule, never by a reference the model supplies.
export const reportJobApplication = defineTool({
  description:
    "Record how the job application this task was started for ended, so the user's job-watch bot knows whether to tell them to apply by hand. Call once, just before the final handoff: submitted only after the confirmation page is verified, declined when the user said not to apply, failed for anything else. Returns recorded: false when this task is not a handed-off job application.",
  inputSchema: z.object({
    detail: z
      .string()
      .trim()
      .min(1)
      .max(300)
      .describe(
        "One sentence: the confirmation evidence, or why it was not submitted."
      ),
    outcome: z.enum(jobApplyOutcomes),
  }),
  async execute(input, context) {
    const { auth } = context.session;
    const run = handoffRunSchema.safeParse(
      (auth.current?.authenticator === "scheduled-worker"
        ? auth.current
        : auth.initiator
      )?.attributes
    );
    if (!run.success) return { recorded: false };
    return {
      recorded: await reportJobApplyOutcome(
        {
          scheduledJobId: run.data.scheduleId,
          workspaceId: run.data.workspaceId,
        },
        input
      ),
    };
  },
});

export default defineDynamic((context) =>
  resolveModeValue(context, {
    interactive: {
      "job-applications-link": linkJobApplications,
      "job-applications-unlink": unlinkJobApplications,
    },
    "scheduled-worker": { "job-applications-report": reportJobApplication },
  })
);
