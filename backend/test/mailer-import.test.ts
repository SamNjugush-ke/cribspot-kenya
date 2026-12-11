import { describe, expect, it, vi } from "vitest";

// Replace the SMTP transport factory so any connection attempt is observable.
const createTransport = vi.fn(() => ({
  verify: vi.fn(async () => true),
  sendMail: vi.fn(),
  close: vi.fn(),
}));
vi.mock("nodemailer", () => ({ default: { createTransport }, createTransport }));

describe("mailer import side effects (H-011)", () => {
  it("importing createApp() opens no SMTP connection", async () => {
    await import("../src/app");
    await new Promise((r) => setTimeout(r, 50)); // let any stray import-time promise run
    expect(createTransport).not.toHaveBeenCalled();
  });

  it("verifySmtp() is the explicit way to check SMTP (and the spy observes it)", async () => {
    const { verifySmtp } = await import("../src/utils/mailer");
    await verifySmtp();
    expect(createTransport).toHaveBeenCalled();
  });
});
