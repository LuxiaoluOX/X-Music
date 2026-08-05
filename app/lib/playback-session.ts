export const MAX_PLAYBACK_QUEUE_LENGTH = 200;
export const MAX_PLAYBACK_PROGRESS_MS = 2_147_483_647;

export type PlaybackSessionInput = {
  currentTrackId: string;
  progressMs: number;
  completed: boolean;
  queueTrackIds: string[];
  expectedVersion: number;
};

export class PlaybackSessionValidationError extends Error {}

export function parsePlaybackSessionInput(value: unknown): PlaybackSessionInput {
  if (!isRecord(value)) {
    throw new PlaybackSessionValidationError("Playback session payload must be an object.");
  }

  const currentTrackId = readNonEmptyString(value.currentTrackId, "currentTrackId");
  const progressMs = readInteger(value.progressMs, "progressMs", 0, MAX_PLAYBACK_PROGRESS_MS);
  const expectedVersion = readInteger(value.expectedVersion, "expectedVersion", 0, Number.MAX_SAFE_INTEGER);

  if (typeof value.completed !== "boolean") {
    throw new PlaybackSessionValidationError("completed must be a boolean.");
  }
  if (!Array.isArray(value.queueTrackIds)) {
    throw new PlaybackSessionValidationError("queueTrackIds must be an array.");
  }
  if (value.queueTrackIds.length > MAX_PLAYBACK_QUEUE_LENGTH) {
    throw new PlaybackSessionValidationError(
      `queueTrackIds can contain at most ${MAX_PLAYBACK_QUEUE_LENGTH} tracks.`,
    );
  }

  const queueTrackIds = value.queueTrackIds.map((trackId, index) =>
    readNonEmptyString(trackId, `queueTrackIds[${index}]`));

  return {
    currentTrackId,
    progressMs,
    completed: value.completed,
    queueTrackIds,
    expectedVersion,
  };
}

function readInteger(
  value: unknown,
  field: string,
  minimum: number,
  maximum: number,
) {
  if (!Number.isSafeInteger(value) || Number(value) < minimum || Number(value) > maximum) {
    throw new PlaybackSessionValidationError(
      `${field} must be an integer from ${minimum} through ${maximum}.`,
    );
  }
  return Number(value);
}

function readNonEmptyString(value: unknown, field: string) {
  if (typeof value !== "string" || value.trim() === "") {
    throw new PlaybackSessionValidationError(`${field} must be a non-empty string.`);
  }
  return value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
