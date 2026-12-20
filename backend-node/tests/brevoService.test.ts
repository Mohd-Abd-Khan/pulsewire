import { loadEnvConfig } from "../src/config/env";
import {
  BREVO_SMTP_EMAIL_URL,
  BrevoErrorLogEntry,
  BrevoLogger,
  sendVerificationOtpEmail,
} from "../src/services/brevo.service";
import { AppError } from "../src/utils/AppError";

describe("Brevo Transactional Email Service (Mocked HTTP)", () => {
  const validConfig = loadEnvConfig({
    BREVO_API_KEY: "xkeysib-secret-api-key-never-leak",
    BREVO_SENDER_EMAIL: "noreply@pulsewire.example",
    BREVO_SENDER_NAME: "PulseWire",
    OTP_EXPIRY_MINUTES: "5",
  });

  it("calls Brevo SMTP endpoint with required headers, sender, recipient, and 6-digit OTP content", async () => {
    const fetchMock = jest.fn(async () => ({
      ok: true,
      status: 201,
    })) as unknown as typeof fetch;

    await sendVerificationOtpEmail(
      {
        email: "aarav@example.com",
        name: "Aarav Sharma",
        otp: "482910",
      },
      { config: validConfig, fetchFn: fetchMock }
    );

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = (fetchMock as jest.Mock).mock.calls[0] as [
      string,
      RequestInit,
    ];
    expect(url).toBe(BREVO_SMTP_EMAIL_URL);
    expect(init.method).toBe("POST");
    expect(init.headers).toEqual({
      "api-key": "xkeysib-secret-api-key-never-leak",
      "Content-Type": "application/json",
      Accept: "application/json",
    });
    expect(init.signal).toBeDefined();

    const body = JSON.parse(String(init.body)) as {
      sender: { email: string; name: string };
      to: Array<{ email: string; name: string }>;
      subject: string;
      htmlContent: string;
      textContent: string;
    };

    expect(body.sender).toEqual({
      email: "noreply@pulsewire.example",
      name: "PulseWire",
    });
    expect(body.to).toEqual([
      { email: "aarav@example.com", name: "Aarav Sharma" },
    ]);
    expect(body.subject).toBe("Your PulseWire verification code");
    expect(body.htmlContent).toContain("482910");
    expect(body.htmlContent).toContain("5 minutes");
    expect(body.textContent).toContain("482910");
    expect(body.textContent).toContain("5 minutes");
  });

  it("maps non-2xx Brevo responses to HTTP 503 without leaking API key or OTP", async () => {
    const fetchMock = jest.fn(async () => ({
      ok: false,
      status: 401,
      text: async () => "Unauthorized xkeysib-secret-api-key-never-leak",
    })) as unknown as typeof fetch;

    let caught: unknown;
    try {
      await sendVerificationOtpEmail(
        { email: "a@example.com", name: "A", otp: "123456" },
        { config: validConfig, fetchFn: fetchMock }
      );
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(AppError);
    expect((caught as AppError).statusCode).toBe(503);
    expect((caught as AppError).message).not.toContain(
      "xkeysib-secret-api-key-never-leak"
    );
    expect((caught as AppError).message).not.toContain("123456");
  });

  it("maps Brevo timeouts and network failures to HTTP 503 safely", async () => {
    const timeoutError = new Error("The operation was aborted due to timeout");
    timeoutError.name = "TimeoutError";
    const timeoutFetch = jest.fn(async () => {
      throw timeoutError;
    }) as unknown as typeof fetch;

    await expect(
      sendVerificationOtpEmail(
        { email: "a@example.com", name: "A", otp: "123456" },
        { config: validConfig, fetchFn: timeoutFetch }
      )
    ).rejects.toMatchObject({ statusCode: 503 });

    const networkFetch = jest.fn(async () => {
      throw new Error("ECONNREFUSED xkeysib-secret-api-key-never-leak");
    }) as unknown as typeof fetch;

    let caught: unknown;
    try {
      await sendVerificationOtpEmail(
        { email: "a@example.com", name: "A", otp: "123456" },
        { config: validConfig, fetchFn: networkFetch }
      );
    } catch (err) {
      caught = err;
    }

    expect(caught).toMatchObject({ statusCode: 503 });
    expect((caught as Error).message).not.toContain(
      "xkeysib-secret-api-key-never-leak"
    );
  });

  it("rejects missing Brevo configuration with HTTP 503 when invoked", async () => {
    const unconfigured = loadEnvConfig({});
    await expect(
      sendVerificationOtpEmail(
        { email: "a@example.com", name: "A", otp: "123456" },
        { config: unconfigured }
      )
    ).rejects.toMatchObject({ statusCode: 503 });
  });

  it("classifies 400, 401, 403, and 5xx Brevo responses as 503 with sanitized logs", async () => {
    const cases = [
      {
        status: 400,
        body: JSON.stringify({
          code: "invalid_parameter",
          message: "Bad sender for aarav@example.com",
        }),
        expectedCategory: "bad_request",
        expectedBrevoCode: "invalid_parameter",
      },
      {
        status: 401,
        body: JSON.stringify({
          code: "unauthorized",
          message: "Invalid xkeysib-secret-api-key-never-leak",
        }),
        expectedCategory: "unauthorized",
        expectedBrevoCode: "unauthorized",
      },
      {
        status: 403,
        body: JSON.stringify({
          code: "permission_denied",
          message: "IP blocked for aarav@example.com",
        }),
        expectedCategory: "forbidden",
        expectedBrevoCode: "permission_denied",
      },
      {
        status: 502,
        body: JSON.stringify({
          code: "upstream_gateway_error",
          message: "Upstream error",
        }),
        expectedCategory: "upstream_error",
        expectedBrevoCode: "upstream_gateway_error",
      },
      {
        status: 500,
        body: "<html>Internal Error xkeysib-secret-api-key-never-leak</html>",
        expectedCategory: "upstream_error",
        expectedBrevoCode: undefined,
      },
    ] as const;

    for (const tc of cases) {
      const logs: BrevoErrorLogEntry[] = [];
      const logger: BrevoLogger = { error: (entry) => logs.push(entry) };
      const fetchMock = jest.fn(async () => ({
        ok: false,
        status: tc.status,
        text: async () => tc.body,
      })) as unknown as typeof fetch;

      let caught: unknown;
      try {
        await sendVerificationOtpEmail(
          { email: "aarav@example.com", name: "Aarav", otp: "482910" },
          { config: validConfig, fetchFn: fetchMock, logger }
        );
      } catch (err) {
        caught = err;
      }

      expect(caught).toBeInstanceOf(AppError);
      expect((caught as AppError).statusCode).toBe(503);
      expect(logs).toEqual([
        {
          event: "brevo_email_send_failed",
          category: tc.expectedCategory,
          statusCode: tc.status,
          ...(tc.expectedBrevoCode ? { brevoErrorCode: tc.expectedBrevoCode } : {}),
        },
      ]);

      const serialized = JSON.stringify(logs) + (caught as AppError).message;
      expect(serialized).not.toContain("xkeysib-secret-api-key-never-leak");
      expect(serialized).not.toContain("482910");
      expect(serialized).not.toContain("aarav@example.com");
      expect(serialized).not.toContain("api-key");
      expect(serialized).not.toContain("Bad sender");
    }
  });

  it("distinguishes upstream 429 rate-limit responses with HTTP 429 and sanitized logs", async () => {
    const logs: BrevoErrorLogEntry[] = [];
    const logger: BrevoLogger = { error: (entry) => logs.push(entry) };
    const fetchMock = jest.fn(async () => ({
      ok: false,
      status: 429,
      text: async () =>
        JSON.stringify({
          code: "too_many_requests",
          message: "Rate limit for aarav@example.com with xkeysib-secret-api-key-never-leak",
        }),
    })) as unknown as typeof fetch;

    let caught: unknown;
    try {
      await sendVerificationOtpEmail(
        { email: "aarav@example.com", name: "Aarav", otp: "482910" },
        { config: validConfig, fetchFn: fetchMock, logger }
      );
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(AppError);
    expect((caught as AppError).statusCode).toBe(429);
    expect((caught as AppError).message).toBe(
      "Email verification service is temporarily rate-limited. Please try again shortly."
    );
    expect(logs).toEqual([
      {
        event: "brevo_email_send_failed",
        category: "rate_limited",
        statusCode: 429,
        brevoErrorCode: "too_many_requests",
      },
    ]);

    const serialized = JSON.stringify(logs) + (caught as AppError).message;
    expect(serialized).not.toContain("xkeysib-secret-api-key-never-leak");
    expect(serialized).not.toContain("482910");
    expect(serialized).not.toContain("aarav@example.com");
  });

  it("logs sanitized timeout and network errors and strips unsafe Brevo error codes", async () => {
    const logs: BrevoErrorLogEntry[] = [];
    const logger: BrevoLogger = { error: (entry) => logs.push(entry) };

    const timeoutErr = new Error(
      "Aborted calling api-key xkeysib-secret-api-key-never-leak for aarav@example.com"
    );
    timeoutErr.name = "TimeoutError";
    const timeoutFetch = jest.fn(async () => {
      throw timeoutErr;
    }) as unknown as typeof fetch;

    await expect(
      sendVerificationOtpEmail(
        { email: "aarav@example.com", name: "Aarav", otp: "482910" },
        { config: validConfig, fetchFn: timeoutFetch, logger }
      )
    ).rejects.toMatchObject({ statusCode: 503 });

    const netErr = new Error("connect failed for aarav@example.com otp 482910") as Error & {
      cause?: { code?: string };
    };
    netErr.cause = { code: "ECONNREFUSED" };
    const netFetch = jest.fn(async () => {
      throw netErr;
    }) as unknown as typeof fetch;

    await expect(
      sendVerificationOtpEmail(
        { email: "aarav@example.com", name: "Aarav", otp: "482910" },
        { config: validConfig, fetchFn: netFetch, logger }
      )
    ).rejects.toMatchObject({ statusCode: 503 });

    // Even if upstream JSON.code tries to echo a key, email, or 6-digit OTP, sanitizer drops it
    const poisonedFetch = jest.fn(async () => ({
      ok: false,
      status: 400,
      text: async () =>
        JSON.stringify({ code: "xkeysib-secret-api-key-never-leak" }),
    })) as unknown as typeof fetch;

    await expect(
      sendVerificationOtpEmail(
        { email: "aarav@example.com", name: "Aarav", otp: "482910" },
        { config: validConfig, fetchFn: poisonedFetch, logger }
      )
    ).rejects.toMatchObject({ statusCode: 503 });

    expect(logs).toEqual([
      {
        event: "brevo_email_send_failed",
        category: "timeout",
        networkErrorCode: "TimeoutError",
      },
      {
        event: "brevo_email_send_failed",
        category: "network_error",
        networkErrorCode: "ECONNREFUSED",
      },
      {
        event: "brevo_email_send_failed",
        category: "bad_request",
        statusCode: 400,
      },
    ]);

    const allLogs = JSON.stringify(logs);
    expect(allLogs).not.toContain("xkeysib-secret-api-key-never-leak");
    expect(allLogs).not.toContain("482910");
    expect(allLogs).not.toContain("aarav@example.com");
    expect(allLogs).not.toContain("api-key");
  });

  it("emits safe structured console.error JSON using the default logger without leaking secrets", async () => {
    const consoleSpy = jest.spyOn(console, "error").mockImplementation(() => {});
    try {
      const fetchMock = jest.fn(async () => ({
        ok: false,
        status: 403,
        text: async () =>
          JSON.stringify({
            code: "permission_denied",
            message: "Blocked for aarav@example.com",
          }),
      })) as unknown as typeof fetch;

      await expect(
        sendVerificationOtpEmail(
          { email: "aarav@example.com", name: "Aarav", otp: "482910" },
          { config: validConfig, fetchFn: fetchMock }
        )
      ).rejects.toMatchObject({ statusCode: 503 });

      expect(consoleSpy).toHaveBeenCalledTimes(1);
      const loggedStr = String(consoleSpy.mock.calls[0]?.[0] ?? "");
      expect(JSON.parse(loggedStr)).toEqual({
        event: "brevo_email_send_failed",
        category: "forbidden",
        statusCode: 403,
        brevoErrorCode: "permission_denied",
      });
      expect(loggedStr).not.toContain("xkeysib-secret-api-key-never-leak");
      expect(loggedStr).not.toContain("482910");
      expect(loggedStr).not.toContain("aarav@example.com");
    } finally {
      consoleSpy.mockRestore();
    }
  });
});
