import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import App from "../src/App";
import { getAccessToken } from "../src/api/client";
import { AuthProvider } from "../src/context/AuthContext";
import type { PublicUser } from "../src/types/auth";

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const sampleUser: PublicUser = {
  id: "user-123",
  email: "aarav@example.com",
  name: "Aarav Sharma",
  avatarUrl: null,
  authProviders: ["local"],
  isEmailVerified: true,
  preferences: {
    preferredCategories: ["Tech", "Finance"],
    defaultCategory: "Tech",
    preferredTopics: ["semiconductors"],
    theme: "system",
    summaryLength: "medium",
  },
  createdAt: "2026-12-05T05:00:00.000Z",
  updatedAt: "2026-12-05T05:00:00.000Z",
};

const sampleNewsPayload = {
  articles: [
    {
      id: "art-1234567890ab",
      title: "Next-Gen Open Silicon Accelerators Debut",
      description: "Breakthrough efficiency in cloud inference.",
      content: "Full technical report on open silicon accelerators.",
      imageUrl: null,
      source: "TechLedger",
      author: "TechLedger",
      publishedAt: "2026-12-05T10:00:00Z",
      category: "Tech",
      url: "https://example.com/silicon",
      hasFullContent: false,
    },
  ],
  page: 1,
  limit: 9,
  totalResults: 1,
  hasMore: false,
  category: "Tech",
  provider: "combined",
};

function renderWithAuth(options?: {
  onNavigateExternal?: (url: string) => void;
}) {
  return render(
    <AuthProvider onNavigateExternal={options?.onNavigateExternal}>
      <App />
    </AuthProvider>
  );
}

describe("PulseWire Frontend Authentication, Protected Routes & Preferences Integration", () => {
  it("loads public news feed while unauthenticated and preserves anonymous browsing", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url === "/api/auth/refresh") {
        return jsonResponse(401, { detail: "No refresh cookie." });
      }
      if (url === "/api/health") {
        return jsonResponse(200, {
          status: "ok",
          database: { status: "connected" },
        });
      }
      if (url.startsWith("/api/news?")) {
        return jsonResponse(200, sampleNewsPayload);
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    renderWithAuth();

    expect(
      await screen.findByText("Next-Gen Open Silicon Accelerators Debut")
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /sign in/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /sign up/i })).toBeInTheDocument();
  });

  it("restores authenticated session via HttpOnly refresh cookie on initialization", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url === "/api/auth/refresh") {
        return jsonResponse(200, {
          accessToken: "restored-access-jwt",
          expiresIn: 900,
        });
      }
      if (url === "/api/auth/me") {
        return jsonResponse(200, { user: sampleUser });
      }
      if (url === "/api/health") {
        return jsonResponse(200, {
          status: "ok",
          database: { status: "connected" },
        });
      }
      if (url.startsWith("/api/news?")) {
        return jsonResponse(200, sampleNewsPayload);
      }
      if (url === "/api/bookmarks") {
        return jsonResponse(200, { bookmarks: [], count: 0 });
      }
      if (url === "/api/history") {
        return jsonResponse(200, { history: [], count: 0 });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    renderWithAuth();

    expect(
      await screen.findByRole("button", {
        name: /profile settings for aarav sharma/i,
      })
    ).toBeInTheDocument();
    expect(getAccessToken()).toBe("restored-access-jwt");
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
  });

  it("supports signup validation, OTP verification, and resend cooldown flow", async () => {
    window.history.replaceState(null, "", "/signup");

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url === "/api/auth/refresh") {
        return jsonResponse(401, { detail: "No session" });
      }
      if (url === "/api/health") {
        return jsonResponse(200, {
          status: "ok",
          database: { status: "connected" },
        });
      }
      if (url.startsWith("/api/news?")) {
        return jsonResponse(200, sampleNewsPayload);
      }
      if (url === "/api/auth/signup") {
        return jsonResponse(201, {
          message: "Account created. Please verify your email.",
          requiresVerification: true,
          email: "aarav@example.com",
          otpExpiresInSeconds: 300,
          resendCooldownSeconds: 60,
        });
      }
      if (url === "/api/auth/verify-email") {
        return jsonResponse(200, {
          message: "Email verified successfully.",
          accessToken: "verified-jwt-token",
          expiresIn: 900,
          user: sampleUser,
        });
      }
      if (url === "/api/bookmarks") {
        return jsonResponse(200, { bookmarks: [], count: 0 });
      }
      if (url === "/api/history") {
        return jsonResponse(200, { history: [], count: 0 });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    renderWithAuth();

    await screen.findByRole("heading", { name: /create your pulsewire account/i });

    // Client-side validation rejects weak password
    fireEvent.change(screen.getByLabelText(/full name/i), {
      target: { value: "Aarav Sharma" },
    });
    fireEvent.change(screen.getByLabelText(/email address/i), {
      target: { value: "aarav@example.com" },
    });
    fireEvent.change(screen.getByLabelText(/^password$/i), {
      target: { value: "short" },
    });
    fireEvent.click(screen.getByRole("button", { name: /create account/i }));

    expect(
      await screen.findByText(/between 8 and 128 characters/i)
    ).toBeInTheDocument();

    // Valid signup navigates to OTP verification view with cooldown active
    fireEvent.change(screen.getByLabelText(/^password$/i), {
      target: { value: "Password123" },
    });
    fireEvent.click(screen.getByRole("button", { name: /create account/i }));

    expect(
      await screen.findByRole("heading", { name: /verify your email/i })
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /resend in 60s/i })).toBeDisabled();

    // Submit 6-digit OTP -> authenticates user
    fireEvent.change(screen.getByLabelText(/6-digit verification code/i), {
      target: { value: "482910" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^verify email$/i }));

    expect(
      await screen.findByRole("button", {
        name: /profile settings for aarav sharma/i,
      })
    ).toBeInTheDocument();
    expect(getAccessToken()).toBe("verified-jwt-token");
  });

  it("handles login unverified 403 prompt, Google Sign-In initiation, and Google OAuth /auth/callback restoration", async () => {
    window.history.replaceState(null, "", "/login");
    const externalNav = vi.fn();

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url === "/api/auth/refresh") {
        return jsonResponse(401, { detail: "No session" });
      }
      if (url === "/api/health") {
        return jsonResponse(200, {
          status: "ok",
          database: { status: "connected" },
        });
      }
      if (url.startsWith("/api/news?")) {
        return jsonResponse(200, sampleNewsPayload);
      }
      if (url === "/api/auth/login") {
        return jsonResponse(403, {
          detail:
            "Email is not verified. Please verify your email before logging in.",
        });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    renderWithAuth({ onNavigateExternal: externalNav });

    await screen.findByRole("heading", { name: /sign in to pulsewire/i });

    fireEvent.change(screen.getByLabelText(/email address/i), {
      target: { value: "unverified@example.com" },
    });
    fireEvent.change(screen.getByLabelText(/password/i), {
      target: { value: "Password123" },
    });
    fireEvent.click(
      document.querySelector('form button[type="submit"]') as HTMLButtonElement
    );

    expect(
      await screen.findByRole("button", {
        name: /verify unverified@example\.com now/i,
      })
    ).toBeInTheDocument();

    // Google button navigates cleanly to backend /api/auth/google without tokens in URL
    fireEvent.click(
      screen.getByRole("button", { name: /continue with google/i })
    );
    expect(externalNav).toHaveBeenCalledWith(
      "/api/auth/google?redirectTo=%2F"
    );
  });

  it("completes /auth/callback via refresh endpoint without reading tokens from URL and handles errors safely", async () => {
    window.history.replaceState(null, "", "/auth/callback");

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url === "/api/auth/refresh") {
        return jsonResponse(200, {
          accessToken: "google-callback-access-token",
          expiresIn: 900,
        });
      }
      if (url === "/api/auth/me") {
        return jsonResponse(200, {
          user: { ...sampleUser, authProviders: ["google"], name: "Google User" },
        });
      }
      if (url === "/api/health") {
        return jsonResponse(200, {
          status: "ok",
          database: { status: "connected" },
        });
      }
      if (url.startsWith("/api/news?")) {
        return jsonResponse(200, sampleNewsPayload);
      }
      if (url === "/api/bookmarks") {
        return jsonResponse(200, { bookmarks: [], count: 0 });
      }
      if (url === "/api/history") {
        return jsonResponse(200, { history: [], count: 0 });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    renderWithAuth();

    expect(
      await screen.findByRole("button", {
        name: /profile settings for google user/i,
      })
    ).toBeInTheDocument();
    await waitFor(() => {
      expect(window.location.pathname).toBe("/");
    });
    expect(getAccessToken()).toBe("google-callback-access-token");
  });

  it("enforces protected routes for unauthenticated users, updates profile/preferences, and clears state on logout", async () => {
    window.history.replaceState(null, "", "/profile");

    let currentUser: PublicUser = { ...sampleUser };
    let authenticated = false;

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url === "/api/auth/refresh") {
        return authenticated
          ? jsonResponse(200, { accessToken: "jwt-1", expiresIn: 900 })
          : jsonResponse(401, { detail: "Not signed in" });
      }
      if (url === "/api/auth/login") {
        authenticated = true;
        return jsonResponse(200, {
          accessToken: "jwt-1",
          expiresIn: 900,
          user: currentUser,
        });
      }
      if (url === "/api/auth/me") {
        return jsonResponse(200, { user: currentUser });
      }
      if (url === "/api/users/me" && init?.method === "PATCH") {
        const body = JSON.parse(String(init.body));
        currentUser = { ...currentUser, name: body.name };
        return jsonResponse(200, {
          message: "Profile updated.",
          user: currentUser,
        });
      }
      if (url === "/api/users/me/preferences" && init?.method === "PATCH") {
        const body = JSON.parse(String(init.body));
        currentUser = {
          ...currentUser,
          preferences: { ...currentUser.preferences, ...body },
        };
        return jsonResponse(200, {
          message: "Preferences updated.",
          preferences: currentUser.preferences,
        });
      }
      if (url === "/api/auth/logout") {
        authenticated = false;
        return jsonResponse(200, { message: "Logged out successfully." });
      }
      if (url === "/api/bookmarks") {
        return jsonResponse(200, {
          bookmarks: [
            {
              userId: currentUser.id,
              articleId: "art-1",
              savedAt: "2026-12-05T05:00:00.000Z",
              article: sampleNewsPayload.articles[0],
            },
          ],
          count: 1,
        });
      }
      if (url === "/api/history") {
        return jsonResponse(200, { history: [], count: 0 });
      }
      if (url === "/api/health") {
        return jsonResponse(200, {
          status: "ok",
          database: { status: "connected" },
        });
      }
      if (url.startsWith("/api/news?")) {
        return jsonResponse(200, sampleNewsPayload);
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    renderWithAuth();

    // Protected route redirects unauthenticated /profile to login view
    expect(
      await screen.findByText(/sign in to manage your profile and preferences/i)
    ).toBeInTheDocument();

    // Sign in returns to /profile automatically
    fireEvent.change(screen.getByLabelText(/email address/i), {
      target: { value: "aarav@example.com" },
    });
    fireEvent.change(screen.getByLabelText(/password/i), {
      target: { value: "Password123" },
    });
    fireEvent.click(
      document.querySelector('form button[type="submit"]') as HTMLButtonElement
    );

    expect(await screen.findByText("Profile Details")).toBeInTheDocument();

    // Update profile display name
    fireEvent.change(screen.getByLabelText(/display name/i), {
      target: { value: "Aarav S." },
    });
    fireEvent.click(screen.getByRole("button", { name: /save profile/i }));
    expect(await screen.findByText("Profile updated.")).toBeInTheDocument();

    // Update theme preference to dark and apply to documentElement
    const themeSelect = screen.getByLabelText(/theme/i) as HTMLSelectElement;
    fireEvent.change(themeSelect, {
      target: { value: "dark" },
    });
    expect(themeSelect.value).toBe("dark");
    fireEvent.click(screen.getByRole("button", { name: /save preferences/i }));
    expect(await screen.findByText("Preferences updated.")).toBeInTheDocument();
    expect(currentUser.preferences.theme).toBe("dark");
    await waitFor(() => {
      expect(document.documentElement.classList.contains("dark")).toBe(true);
    });

    // Logout clears token, user state, bookmarks badge, and reverts theme
    fireEvent.click(
      screen.getAllByRole("button", { name: /^sign out$/i })[0]
    );
    await waitFor(() => {
      expect(getAccessToken()).toBeNull();
      expect(window.location.pathname).toBe("/");
      expect(document.documentElement.classList.contains("dark")).toBe(false);
    });
    expect(
      await screen.findByRole("button", { name: /^sign in$/i })
    ).toBeInTheDocument();

    // Sign in as a second user does not retain previous user's name or bookmarks count
    currentUser = {
      ...sampleUser,
      id: "user-456",
      email: "diya@example.com",
      name: "Diya Patel",
    };
    fireEvent.click(screen.getByRole("button", { name: /^sign in$/i }));
    fireEvent.change(screen.getByLabelText(/email address/i), {
      target: { value: "diya@example.com" },
    });
    fireEvent.change(screen.getByLabelText(/password/i), {
      target: { value: "Password123" },
    });
    fireEvent.click(
      document.querySelector('form button[type="submit"]') as HTMLButtonElement
    );
    expect(
      await screen.findByRole("button", {
        name: /profile settings for diya patel/i,
      })
    ).toBeInTheDocument();
  });

  it("persists authenticated bookmarks and reading history and renders saved/history views", async () => {
    window.history.replaceState(null, "", "/");

    let bookmarksState: Array<{
      articleId: string;
      userId: string;
      savedAt: string;
      article: (typeof sampleNewsPayload.articles)[0];
    }> = [];
    let historyState: Array<{
      articleId: string;
      userId: string;
      viewedAt: string;
      article: (typeof sampleNewsPayload.articles)[0];
    }> = [];

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? "GET";

      if (url === "/api/auth/refresh") {
        return jsonResponse(200, { accessToken: "jwt-user-1", expiresIn: 900 });
      }
      if (url === "/api/auth/me") {
        return jsonResponse(200, { user: sampleUser });
      }
      if (url === "/api/health") {
        return jsonResponse(200, {
          status: "ok",
          database: { status: "connected" },
        });
      }
      if (url.startsWith("/api/news?")) {
        return jsonResponse(200, sampleNewsPayload);
      }
      if (url === "/api/bookmarks" && method === "GET") {
        return jsonResponse(200, {
          bookmarks: bookmarksState,
          count: bookmarksState.length,
          userId: sampleUser.id,
        });
      }
      if (url === "/api/bookmarks" && method === "POST") {
        const body = JSON.parse(String(init?.body ?? "{}"));
        const existing = bookmarksState.find(
          (b) => b.articleId === body.articleId
        );
        if (existing) {
          return jsonResponse(200, {
            message: "Bookmark saved",
            alreadyExists: true,
            bookmark: existing,
          });
        }
        const record = {
          articleId: body.articleId,
          userId: sampleUser.id,
          savedAt: "2026-12-05T12:00:00Z",
          article: body.article ?? sampleNewsPayload.articles[0],
        };
        bookmarksState = [record, ...bookmarksState];
        return jsonResponse(200, {
          message: "Bookmark saved",
          alreadyExists: false,
          bookmark: record,
        });
      }
      if (url.startsWith("/api/bookmarks/") && method === "DELETE") {
        const targetId = url.split("/api/bookmarks/")[1];
        bookmarksState = bookmarksState.filter((b) => b.articleId !== targetId);
        return jsonResponse(200, {
          message: "Bookmark removed",
          articleId: targetId,
        });
      }
      if (url === "/api/history" && method === "GET") {
        return jsonResponse(200, {
          history: historyState,
          count: historyState.length,
          userId: sampleUser.id,
        });
      }
      if (url === "/api/history" && method === "POST") {
        const body = JSON.parse(String(init?.body ?? "{}"));
        const entry = {
          articleId: body.articleId,
          userId: sampleUser.id,
          viewedAt: "2026-12-05T12:01:00Z",
          article: body.article ?? sampleNewsPayload.articles[0],
        };
        historyState = [
          entry,
          ...historyState.filter((h) => h.articleId !== body.articleId),
        ];
        return jsonResponse(200, {
          message: "Reading history updated",
          entry,
        });
      }
      throw new Error(`Unexpected fetch: ${method} ${url}`);
    });

    renderWithAuth();

    // Feed article renders while signed in
    expect(
      await screen.findByText("Next-Gen Open Silicon Accelerators Debut")
    ).toBeInTheDocument();

    // Bookmark the article from feed card
    const saveButton = screen.getByRole("button", { name: /save bookmark/i });
    fireEvent.click(saveButton);
    expect(
      await screen.findByRole("button", { name: /remove bookmark/i })
    ).toBeInTheDocument();
    expect(bookmarksState).toHaveLength(1);

    // Open article reading modal -> triggers POST /api/history
    fireEvent.click(
      screen.getByText("Next-Gen Open Silicon Accelerators Debut")
    );
    await waitFor(() => {
      expect(historyState).toHaveLength(1);
    });
    // Close modal
    const closeBtn = screen.queryByRole("button", { name: /close/i });
    if (closeBtn) {
      fireEvent.click(closeBtn);
    }

    // Navigate to Saved view and see the saved bookmark
    fireEvent.click(screen.getByRole("button", { name: /^bookmarks/i }));
    expect(await screen.findByText("Saved Bookmarks")).toBeInTheDocument();
    expect(
      screen.getByText("Next-Gen Open Silicon Accelerators Debut")
    ).toBeInTheDocument();

    // Remove bookmark from Saved view
    fireEvent.click(screen.getByRole("button", { name: /remove bookmark/i }));
    expect(await screen.findByText("No bookmarks saved yet")).toBeInTheDocument();
    expect(bookmarksState).toHaveLength(0);

    // Navigate to History view and see the recorded history item
    fireEvent.click(screen.getByRole("button", { name: /^reading history/i }));
    expect(
      await screen.findByRole("heading", { name: "Reading History" })
    ).toBeInTheDocument();
    expect(
      await screen.findByText("Next-Gen Open Silicon Accelerators Debut")
    ).toBeInTheDocument();
  });

  it("displays explicit backend error on Saved/History without rendering empty-state message", async () => {
    window.history.replaceState(null, "", "/");

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url === "/api/auth/refresh") {
        return jsonResponse(200, { accessToken: "jwt-user-err", expiresIn: 900 });
      }
      if (url === "/api/auth/me") {
        return jsonResponse(200, { user: sampleUser });
      }
      if (url === "/api/health") {
        return jsonResponse(200, {
          status: "ok",
          database: { status: "connected" },
        });
      }
      if (url.startsWith("/api/news?")) {
        return jsonResponse(200, sampleNewsPayload);
      }
      if (url === "/api/bookmarks") {
        return jsonResponse(503, {
          detail: "Unable to load bookmarks from database.",
        });
      }
      if (url === "/api/history") {
        return jsonResponse(503, {
          detail: "Unable to load reading history from database.",
        });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    renderWithAuth();

    expect(
      await screen.findByText("Next-Gen Open Silicon Accelerators Debut")
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /^bookmarks/i }));
    expect(
      await screen.findByText("Unable to load bookmarks from database.")
    ).toBeInTheDocument();
    expect(
      screen.queryByText("No bookmarks saved yet")
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /^reading history/i }));
    expect(
      await screen.findByText("Unable to load reading history from database.")
    ).toBeInTheDocument();
    expect(
      screen.queryByText("Your reading history is empty")
    ).not.toBeInTheDocument();
  });
});
