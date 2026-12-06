import {
  maximumResumeBytes,
  resumeStorageConfigured,
  saveResume,
} from "@db/services/job-applications";
import { authorizeHandoff, handoffResponse } from "../_lib/handoff";

export const runtime = "nodejs";

const pdfSignature = "%PDF-";

export async function PUT(request: Request) {
  const target = await authorizeHandoff(request);
  if (target instanceof Response) return target;
  if (!resumeStorageConfigured()) {
    return handoffResponse(503, { error: "Blob storage is not configured." });
  }
  const filename = /^[\w .()-]{1,120}\.pdf$/iu.exec(
    request.headers.get("x-filename") ?? ""
  )?.[0];
  if (!filename) {
    return handoffResponse(422, {
      error: "Send the PDF's file name in the x-filename header.",
    });
  }
  if (Number(request.headers.get("content-length")) > maximumResumeBytes) {
    return handoffResponse(413, { error: "The résumé is larger than 5 MB." });
  }
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.byteLength > maximumResumeBytes) {
    return handoffResponse(413, { error: "The résumé is larger than 5 MB." });
  }
  if (
    new TextDecoder().decode(bytes.subarray(0, pdfSignature.length)) !==
    pdfSignature
  ) {
    return handoffResponse(422, { error: "The résumé must be a PDF." });
  }
  await saveResume(target, { bytes, filename });
  return handoffResponse(200, { byteSize: bytes.byteLength, filename });
}
