import { describe, expect, test } from "vitest";
import {
  CREATE_DATABASE_PERMISSION_ERROR,
  explainCreateDatabaseError,
  isLocalPostgresUrl,
  quotedDatabaseName,
  runWithCleanup,
  TemporaryDatabaseManager,
} from "./database-test-helpers";

describe("database integration test safeguards", () => {
  test.each([
    "postgresql://user:pass@localhost:5432/x_music",
    "postgresql://user:pass@127.0.0.1:5432/x_music",
    "postgresql://user:pass@[::1]:5432/x_music",
  ])("accepts local PostgreSQL URL %s", (url) => {
    expect(isLocalPostgresUrl(url)).toBe(true);
  });

  test.each([
    "postgresql://user:pass@192.168.1.3:5432/x_music",
    "postgresql://user:pass@db.example.com:5432/x_music",
    "postgresql://user:pass@[2001:db8::1]:5432/x_music",
  ])("rejects remote PostgreSQL URL %s", (url) => {
    expect(isLocalPostgresUrl(url)).toBe(false);
  });

  test("explains missing CREATE DATABASE permission", () => {
    const original = Object.assign(new Error("permission denied"), { code: "42501" });
    const explained = explainCreateDatabaseError(original);
    expect(explained).toBeInstanceOf(Error);
    expect((explained as Error).message).toBe(CREATE_DATABASE_PERMISSION_ERROR);
    expect((explained as Error).cause).toBe(original);
  });

  test("retains strict temporary database name validation", () => {
    expect(quotedDatabaseName("x_music_test_123_valid")).toBe('"x_music_test_123_valid"');
    expect(() => quotedDatabaseName("x_music_test_safe; DROP DATABASE postgres"))
      .toThrow("Refusing unsafe temporary database name");
  });

  test("refuses to delete ordinary, other-run, and untracked databases", async () => {
    const client = { query: async () => ({ rows: [] }) } as never;
    const manager = new TemporaryDatabaseManager(
      client,
      "postgresql://user:pass@localhost:5432/x_music",
    );

    await expect(manager.drop("postgres")).rejects.toThrow("unsafe temporary database name");
    await expect(manager.drop("x_music_test_999_other_run_abc"))
      .rejects.toThrow("outside the current test run");
    await expect(manager.drop(`x_music_test_${manager.runId}_untracked_abc`))
      .rejects.toThrow("untracked temporary database");
  });

  test("preserves the primary error and attaches later cleanup failures", async () => {
    const primaryError = new Error("primary test failure");
    const cleanupError = new Error("disconnect failure");
    let laterCleanupRan = false;

    let received: unknown;
    try {
      await runWithCleanup(
        async () => { throw primaryError; },
        [
          { label: "disconnect", run: async () => { throw cleanupError; } },
          { label: "drop", run: async () => { laterCleanupRan = true; } },
        ],
      );
    } catch (error) {
      received = error;
    }

    expect(received).toBe(primaryError);
    expect(laterCleanupRan).toBe(true);
    expect((primaryError as Error & { cleanupFailures: unknown[] }).cleanupFailures)
      .toEqual([{ label: "disconnect", error: cleanupError }]);
  });

  test("reports cleanup failure when the primary operation succeeds", async () => {
    const cleanupError = new Error("drop failure");
    let laterCleanupRan = false;

    await expect(runWithCleanup(
      async () => "success",
      [
        { label: "drop", run: async () => { throw cleanupError; } },
        { label: "close admin", run: async () => { laterCleanupRan = true; } },
      ],
    )).rejects.toMatchObject({
      name: "AggregateError",
      message: "Cleanup failed: drop",
      errors: [cleanupError],
    });
    expect(laterCleanupRan).toBe(true);
  });
});
