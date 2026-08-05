import { describe, expect, it } from "vitest";

import {
  MAX_PLAYBACK_PROGRESS_MS,
  MAX_PLAYBACK_QUEUE_LENGTH,
  parsePlaybackSessionInput,
  PlaybackSessionValidationError,
} from "./playback-session";

describe("playback session input contract", () => {
  it("accepts exact boundary values without changing queue order", () => {
    const queueTrackIds = Array.from(
      { length: MAX_PLAYBACK_QUEUE_LENGTH },
      (_, index) => `track-${index}`,
    );

    expect(parsePlaybackSessionInput({
      currentTrackId: "track-0",
      progressMs: MAX_PLAYBACK_PROGRESS_MS,
      completed: true,
      queueTrackIds,
      expectedVersion: 0,
    })).toEqual({
      currentTrackId: "track-0",
      progressMs: MAX_PLAYBACK_PROGRESS_MS,
      completed: true,
      queueTrackIds,
      expectedVersion: 0,
    });
  });

  it.each([
    ["non-object", null],
    ["empty current track", { currentTrackId: "", progressMs: 0, completed: false, queueTrackIds: [], expectedVersion: 0 }],
    ["negative progress", { currentTrackId: "track", progressMs: -1, completed: false, queueTrackIds: [], expectedVersion: 0 }],
    ["fractional progress", { currentTrackId: "track", progressMs: 0.5, completed: false, queueTrackIds: [], expectedVersion: 0 }],
    ["invalid completed", { currentTrackId: "track", progressMs: 0, completed: "false", queueTrackIds: [], expectedVersion: 0 }],
    ["negative version", { currentTrackId: "track", progressMs: 0, completed: false, queueTrackIds: [], expectedVersion: -1 }],
    ["oversized queue", {
      currentTrackId: "track",
      progressMs: 0,
      completed: false,
      queueTrackIds: Array.from({ length: MAX_PLAYBACK_QUEUE_LENGTH + 1 }, (_, index) => `track-${index}`),
      expectedVersion: 0,
    }],
  ])("rejects %s", (_label, value) => {
    expect(() => parsePlaybackSessionInput(value)).toThrow(PlaybackSessionValidationError);
  });
});
