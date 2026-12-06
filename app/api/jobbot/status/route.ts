import { readJobApplyOutcomes } from "@db/services/job-applications";
import {
  authorizeHandoff,
  handoffResponse,
  statusRequestSchema,
} from "../_lib/handoff";

export const runtime = "nodejs";

// A POST because handoff keys contain company names and do not belong in a URL.
export async function POST(request: Request) {
  const target = await authorizeHandoff(request);
  if (target instanceof Response) return target;

  const body: unknown = await request.json().catch(() => undefined);
  const input = statusRequestSchema.safeParse(body);
  if (!input.success) {
    return handoffResponse(422, {
      error: "Send up to 100 handoff keys as `keys`.",
    });
  }
  return handoffResponse(200, {
    applications: await readJobApplyOutcomes(target, input.data.keys),
  });
}
