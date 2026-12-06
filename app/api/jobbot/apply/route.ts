import { createJobApplyHandoff } from "@db/services/job-applications";
import {
  applyPrompt,
  applyRequestSchema,
  authorizeHandoff,
  handoffResponse,
  maximumApplyPromptCharacters,
} from "../_lib/handoff";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const target = await authorizeHandoff(request);
  if (target instanceof Response) return target;

  const body: unknown = await request.json().catch(() => undefined);
  const input = applyRequestSchema.safeParse(body);
  if (!input.success) {
    return handoffResponse(422, {
      error: "Invalid application handoff.",
      issues: input.error.issues.map(({ message, path }) => ({
        message,
        path: path.join("."),
      })),
    });
  }
  const prompt = applyPrompt(input.data);
  if (prompt.length > maximumApplyPromptCharacters) {
    return handoffResponse(413, {
      error: "The posting and applicant facts are too long for one handoff.",
    });
  }
  const handoff = await createJobApplyHandoff(target, {
    handoffKey: input.data.key,
    prompt,
  });
  return handoffResponse(handoff.created ? 201 : 200, handoff);
}
