import { describe, expect, it, vi } from "vitest";
import {
  ApiError,
  authApi,
  getAccessToken,
  newsApi,
  resetClientAuthStateForTests,
  setAccessToken,
  setSessionInvalidatedHandler,
  usersApi,
} from "../src/api/client";

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("API Client & Single-Flight Access Token Lifecycle", () => {
  it("stores access tokens strictly in memory and never touches localStorage or sessionStorage", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      jsonResponse(200, {
        accessToken: "in-memory-access-jwt",
        expiresIn: 900,
        user: {
          id: "u1",
          email: "aarav@example.com",
          name: "Aarav",
          avatarUrl: null,
          authProviders: ["local"],
          isEmailVerified: true,
          preferences: {
            preferredCategories: ["Tech"],
            defaultCategory: "Tech",
            preferredTopics: [],
            theme: "system",
            summaryLength: "medium",
          },
          createdAt: "2026-12-05T00:00:00.000Z",
          updatedAt: "2026-12-05T00:00:00.000Z",
        },
      })
    );

    await authApi.login({ email: "aarav@example.com", password: "Password123" });

    expect(getAccessToken()).toBe("in-memory-access-jwt");
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/auth/login",
      expect.objectContaining({ credentials: "include" })
    );
  });

  it("deduplicates concurrent 401 refreshes into a single /api/auth/refresh call and retries once", async () => {
    setAccessToken("expired-access-token");

    let refreshCount = 0;
    let meCalls = 0;
    let profileCalls = 0;

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      const authHeader = (init?.headers as Record<string, string>)?.Authorization;

      if (url === "/api/auth/refresh") {
        refreshCount += 1;
        expect(init?.credentials).toBe("include");
        await new Promise((r) => setTimeout(r, 15));
        return jsonResponse(200, {
          accessToken: "fresh-access-token",
          expiresIn: 900,
        });
      }

      if (url === "/api/auth/me") {
        meCalls += 1;
        if (authHeader === "Bearer fresh-access-token") {
          return jsonResponse(200, { user: { id: "u1", name: "Aarav" } });
        }
        return jsonResponse(401, { detail: "Access token expired." });
      }

      if (url === "/api/users/me") {
        profileCalls += 1;
        if (authHeader === "Bearer fresh-access-token") {
          return jsonResponse(200, {
            message: "Profile updated.",
            user: { id: "u1", name: "Aarav Updated" },
          });
        }
        return jsonResponse(401, { detail: "Access token expired." });
      }

      throw new Error(`Unexpected fetch: ${url}`);
    });

    const [meRes, profileRes] = await Promise.all([
      authApi.getMe(),
      usersApi.updateProfile({ name: "Aarav Updated" }),
    ]);

    expect(refreshCount).toBe(1);
    expect(meCalls).toBe(2);
    expect(profileCalls).toBe(2);
    expect(meRes.user.name).toBe("Aarav");
    expect(profileRes.user.name).toBe("Aarav Updated");
    expect(getAccessToken()).toBe("fresh-access-token");
  });

  it("clears session without infinite loops when refresh fails with 401", async () => {
    setAccessToken("stale-access-token");
    const onInvalidated = vi.fn();
    setSessionInvalidatedHandler(onInvalidated);

    let refreshCalls = 0;
    let meCalls = 0;

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url === "/api/auth/refresh") {
        refreshCalls += 1;
        return jsonResponse(401, { detail: "Refresh token revoked." });
      }
      if (url === "/api/auth/me") {
        meCalls += 1;
        return jsonResponse(401, { detail: "Invalid access token." });
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    await expect(authApi.getMe()).rejects.toBeInstanceOf(ApiError);

    expect(refreshCalls).toBe(1);
    expect(meCalls).toBe(1);
    expect(getAccessToken()).toBeNull();
    expect(onInvalidated).toHaveBeenCalledTimes(1);
  });

  it("attaches Bearer token + credentials to authenticated bookmark/history calls cleanly", async () => {
    resetClientAuthStateForTests();
    setAccessToken("valid-token-123");

    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(200, { bookmarks: [], count: 0 }));

    await newsApi.getBookmarks();

    expect(fetchMock).toHaveBeenCalledWith(
      "/api/bookmarks",
      expect.objectContaining({
        credentials: "include",
        headers: expect.objectContaining({
          Authorization: "Bearer valid-token-123",
        }),
      })
    );
  });
});
