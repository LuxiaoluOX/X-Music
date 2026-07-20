import { randomBytes } from "node:crypto";
import pg from "pg";

export const CREATE_DATABASE_PERMISSION_ERROR =
  "Database integration tests require PostgreSQL permission to create and delete databases.";

export type CleanupTask = {
  label: string;
  run: () => Promise<void> | void;
};

export type CleanupFailure = {
  label: string;
  error: unknown;
};

export async function runCleanupTasks(tasks: CleanupTask[]) {
  const failures: CleanupFailure[] = [];
  for (const task of tasks) {
    try {
      await task.run();
    } catch (error) {
      failures.push({ label: task.label, error });
    }
  }
  return failures;
}

export async function runWithCleanup<T>(
  operation: () => Promise<T>,
  cleanupTasks: CleanupTask[],
) {
  let result: T | undefined;
  let operationError: unknown;
  let operationFailed = false;
  try {
    result = await operation();
  } catch (error) {
    operationFailed = true;
    operationError = error;
  }

  const cleanupFailures = await runCleanupTasks(cleanupTasks);
  if (operationFailed) {
    if (
      cleanupFailures.length > 0
      && typeof operationError === "object"
      && operationError !== null
      && Object.isExtensible(operationError)
    ) {
      Object.defineProperty(operationError, "cleanupFailures", {
        configurable: true,
        enumerable: false,
        value: cleanupFailures,
      });
    }
    throw operationError;
  }
  if (cleanupFailures.length > 0) {
    throw new AggregateError(
      cleanupFailures.map((failure) => failure.error),
      `Cleanup failed: ${cleanupFailures.map((failure) => failure.label).join(", ")}`,
    );
  }
  return result as T;
}

export function isLocalPostgresUrl(connectionString: string) {
  const hostname = new URL(connectionString).hostname.replace(/^\[|\]$/g, "");
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1";
}

export function requireLocalDatabaseUrl(value = process.env.DATABASE_URL) {
  if (!value) {
    throw new Error("DATABASE_URL is required for database integration tests.");
  }
  if (!isLocalPostgresUrl(value)) {
    throw new Error("Database integration tests only run against a local PostgreSQL server.");
  }
  return value;
}

export function explainCreateDatabaseError(error: unknown) {
  const code = typeof error === "object" && error !== null && "code" in error
    ? String(error.code)
    : undefined;
  if (code === "42501") {
    return new Error(CREATE_DATABASE_PERMISSION_ERROR, { cause: error });
  }
  return error;
}

export function withDatabase(connectionString: string, databaseName: string) {
  const url = new URL(connectionString);
  url.pathname = `/${databaseName}`;
  url.searchParams.delete("schema");
  return url.toString();
}

export class TemporaryDatabaseManager {
  readonly runId = `${process.pid}_${randomBytes(5).toString("hex")}`;
  private readonly createdNames = new Set<string>();

  constructor(
    private readonly adminClient: pg.Client,
    private readonly baseConnectionString: string,
  ) {}

  databaseName(label: string) {
    const safeLabel = label.toLowerCase().replace(/[^a-z0-9]+/g, "_");
    return `x_music_test_${this.runId}_${safeLabel}_${randomBytes(3).toString("hex")}`;
  }

  connectionString(databaseName: string) {
    return withDatabase(this.baseConnectionString, databaseName);
  }

  async create(label: string) {
    const name = this.databaseName(label);
    try {
      await this.adminClient.query(`CREATE DATABASE ${quotedDatabaseName(name)}`);
      this.createdNames.add(name);
      return { name, connectionString: this.connectionString(name) };
    } catch (error) {
      throw explainCreateDatabaseError(error);
    }
  }

  async createInitialized<T>(
    label: string,
    initialize: (database: { name: string; connectionString: string }) => Promise<T>,
  ) {
    let database: { name: string; connectionString: string } | undefined;
    try {
      database = await this.create(label);
      return { ...database, value: await initialize(database) };
    } catch (error) {
      if (database) {
        try {
          await this.drop(database.name);
        } catch {
          // Preserve the initialization/migration error; run-level cleanup retries later.
        }
      }
      throw error;
    }
  }

  async drop(databaseName: string) {
    quotedDatabaseName(databaseName);
    const runPrefix = `x_music_test_${this.runId}_`;
    if (!databaseName.startsWith(runPrefix)) {
      throw new Error(`Refusing to delete a database outside the current test run: ${databaseName}`);
    }
    if (!this.createdNames.has(databaseName)) {
      throw new Error(`Refusing to delete an untracked temporary database: ${databaseName}`);
    }
    await this.adminClient.query(
      `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`,
      [databaseName],
    );
    await this.adminClient.query(`DROP DATABASE IF EXISTS ${quotedDatabaseName(databaseName)}`);
    this.createdNames.delete(databaseName);
  }

  async cleanupRun() {
    const prefix = `x_music_test_${this.runId}_`;
    const failures = await runCleanupTasks(
      [...this.createdNames]
        .filter((databaseName) => databaseName.startsWith(prefix))
        .map((databaseName) => ({
          label: `drop ${databaseName}`,
          run: () => this.drop(databaseName),
        })),
    );
    if (failures.length > 0) {
      throw new AggregateError(
        failures.map((failure) => failure.error),
        `Temporary database cleanup failed: ${failures.map((failure) => failure.label).join(", ")}`,
      );
    }
  }

  trackedDatabaseCount() {
    return this.createdNames.size;
  }
}

export function quotedDatabaseName(databaseName: string) {
  if (!/^x_music_test_[a-z0-9_]+$/.test(databaseName)) {
    throw new Error(`Refusing unsafe temporary database name: ${databaseName}`);
  }
  return `"${databaseName}"`;
}
