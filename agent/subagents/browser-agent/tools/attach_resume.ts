import { defineTool } from "eve/tools";
import { z } from "zod";
import { requireWorkerScope } from "@agent/subagents/browser-agent/lib/access";
import { kernel } from "@agent/subagents/browser-agent/lib/kernel";
import { requireOwnedBrowserSession } from "@agent/subagents/browser-agent/lib/owned-browser";
import { readResume } from "@db/services/job-applications";

export default defineTool({
  description:
    "Copy the user's saved résumé PDF into an owned browser's filesystem and return its path. Then attach it with playwright_execute by calling setInputFiles with that path on the form's résumé or CV file input. Use only for a job application the coordinator assigned. Returns available: false when the user has not saved a résumé; report that as a blocker instead of uploading anything else.",
  inputSchema: z.object({ session_id: z.string().min(1) }),
  async execute(input, context) {
    const scope = await requireWorkerScope(context);
    await requireOwnedBrowserSession(scope, input.session_id);
    const resume = await readResume(scope, context.abortSignal);
    if (!resume) return { available: false as const };
    const path = `/tmp/${resume.filename}`;
    await kernel.browsers.fs.writeFile(
      input.session_id,
      resume.bytes,
      { path },
      { signal: context.abortSignal }
    );
    return { available: true as const, path };
  },
});
