import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  createLoginThrottleKeys,
  getClientNetworkSource,
} from "./login-throttle.server";

const originalSecret = process.env.LOGIN_THROTTLE_SECRET;

beforeEach(() => {
  process.env.LOGIN_THROTTLE_SECRET = "unit-test-login-throttle-secret";
});

afterEach(() => {
  if (originalSecret === undefined) delete process.env.LOGIN_THROTTLE_SECRET;
  else process.env.LOGIN_THROTTLE_SECRET = originalSecret;
});

describe("login throttle identity protection", () => {
  it("stores deterministic HMAC digests instead of raw identifiers and network sources", () => {
    const request = new Request("http://localhost/login", {
      headers: { "x-forwarded-for": "203.0.113.8, 10.0.0.1" },
    });
    const keys = createLoginThrottleKeys(request, " Listener_01 ");

    expect(keys.identifierHash).toMatch(/^[a-f0-9]{64}$/);
    expect(keys.networkHash).toMatch(/^[a-f0-9]{64}$/);
    expect(keys.identifierHash).not.toContain("listener_01");
    expect(keys.networkHash).not.toContain("203.0.113.8");
    expect(createLoginThrottleKeys(request, "listener_01")).toEqual(keys);
  });

  it("normalizes equivalent phone identifiers before hashing", () => {
    const request = new Request("http://localhost/login");

    expect(createLoginThrottleKeys(request, "+86 138-0000-0000").identifierHash)
      .toBe(createLoginThrottleKeys(request, "+8613800000000").identifierHash);
  });

  it("prefers the trusted-edge header order and omits unavailable network keys", () => {
    expect(getClientNetworkSource(new Request("http://localhost/login", {
      headers: {
        "cf-connecting-ip": "198.51.100.7",
        "x-forwarded-for": "203.0.113.7, 10.0.0.1",
        "x-real-ip": "192.0.2.7",
      },
    }))).toBe("198.51.100.7");
    expect(getClientNetworkSource(new Request("http://localhost/login"))).toBeNull();
  });
});
