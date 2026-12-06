/* oxlint-disable eslint/no-await-in-loop -- Migrations and their statements must be applied in order. */
import { readdir, readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as Database from "@db";
import * as schema from "../schema";

const databases: PGlite[] = [];

afterEach(async () => {
  vi.restoreAllMocks();
  vi.resetModules();
  await Promise.all(databases.splice(0).map((database) => database.close()));
});

describe("job application handoffs", () => {
  it("starts one application per posting and records how its own run ended", async () => {
    const client = new PGlite();
    databases.push(client);
    const migrations = new URL("../migrations/", import.meta.url);
    for (const file of (await readdir(migrations)).toSorted()) {
      if (!file.endsWith(".sql")) continue;
      const sql = await readFile(new URL(file, migrations), "utf8");
      for (const statement of sql.split("--> statement-breakpoint")) {
        if (statement.trim()) await client.exec(statement);
      }
    }
    const pgliteDatabase = drizzle(client, { schema });
    // SAFETY: PGlite implements the query-builder surface exercised by this service while retaining the shared Drizzle schema.
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- The focused test swaps only the database driver.
    vi.spyOn(Database, "db", "get").mockReturnValue(pgliteDatabase as never);
    const applications = await import("@db/services/job-applications");
    const alice = { userId: "alice", workspaceId: "workspace:alice" };
    await applications.linkJobApplyTarget(alice, {
      conversationChannel: "linq",
      conversationId: "linq:chat-alice",
      replyAnchorMessageId: null,
    });
    const linked = await applications.readSoleJobApplyTarget();
    if (linked.status !== "linked")
      throw new Error("Expected a linked target.");
    const { target } = linked;

    const first = await applications.createJobApplyHandoff(target, {
      handoffKey: "ashby:Etched:1",
      prompt: "Apply to one job.",
    });
    const repeat = await applications.createJobApplyHandoff(target, {
      handoffKey: "ashby:Etched:1",
      prompt: "Apply to one job.",
    });
    const second = await applications.createJobApplyHandoff(target, {
      handoffKey: "ashby:Etched:2",
      prompt: "Apply to another job.",
    });
    expect(first.created).toBe(true);
    expect(repeat).toEqual({ created: false, scheduleId: first.scheduleId });

    const keys = ["ashby:Etched:1", "ashby:Etched:2", "ashby:Etched:unknown"];
    const pending = { at: null, detail: null, outcome: null };
    expect(
      (await applications.readJobApplyOutcomes(target, keys)).toSorted(
        (left, right) => left.key.localeCompare(right.key)
      )
    ).toEqual([
      { ...pending, key: "ashby:Etched:1" },
      { ...pending, key: "ashby:Etched:2" },
    ]);

    const run = {
      scheduledJobId: first.scheduleId,
      workspaceId: alice.workspaceId,
    };
    const at = new Date("2026-12-06T10:00:00.000Z");
    // A run in another workspace, or one that is not a handoff, records nothing.
    expect(
      await applications.reportJobApplyOutcome(
        { ...run, workspaceId: "workspace:bob" },
        { detail: "Submitted.", outcome: "submitted" }
      )
    ).toBe(false);
    expect(
      await applications.reportJobApplyOutcome(
        { ...run, scheduledJobId: "00000000-0000-4000-8000-000000000000" },
        { detail: "Submitted.", outcome: "submitted" }
      )
    ).toBe(false);

    expect(
      await applications.reportJobApplyOutcome(
        run,
        { detail: "A CAPTCHA blocked the form.", outcome: "failed" },
        at
      )
    ).toBe(true);
    expect(
      await applications.reportJobApplyOutcome(
        run,
        { detail: "Confirmation page shown.", outcome: "submitted" },
        at
      )
    ).toBe(true);
    // A submitted application cannot be reported as anything else afterwards.
    expect(
      await applications.reportJobApplyOutcome(run, {
        detail: "The browser expired.",
        outcome: "failed",
      })
    ).toBe(false);
    expect(
      await applications.readJobApplyOutcomes(target, ["ashby:Etched:1"])
    ).toEqual([
      {
        at: at.toISOString(),
        detail: "Confirmation page shown.",
        key: "ashby:Etched:1",
        outcome: "submitted",
      },
    ]);
    expect(second.created).toBe(true);
    expect(
      await applications.readJobApplyOutcomes(target, ["ashby:Etched:2"])
    ).toEqual([{ ...pending, key: "ashby:Etched:2" }]);
    // Applying every migration to a fresh PGlite is slow on a loaded machine.
  }, 30_000);
});
