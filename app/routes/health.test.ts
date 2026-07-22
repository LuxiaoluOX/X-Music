import { describe, expect, it } from "vitest";

import { loader } from "./health";

describe("health route", () => {
  it("returns an HTTP 200 JSON response without accessing application data", async () => {
    const response = loader();

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("application/json");
    await expect(response.json()).resolves.toEqual({
      status: "ok",
      service: "X-Music",
      version: "unknown",
    });
  });
});
