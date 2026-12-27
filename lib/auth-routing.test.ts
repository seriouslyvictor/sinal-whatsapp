import { describe, expect, it } from "vitest";

import { decideAuthAction } from "./auth-routing";

describe("decideAuthAction", () => {
  describe("public paths (no session required)", () => {
    it.each([
      "/login",
      "/api/auth/signin",
      "/api/auth/callback/credentials",
      "/api/auth/session",
      "/api/webhooks/evolution",
      "/api/webhooks/meta",
      "/api/health",
      "/api/sender-number/profile/picture/handoff",
    ])("allows %s when logged out", (pathname) => {
      expect(decideAuthAction(pathname, false)).toEqual({ type: "allow" });
    });
  });

  describe("unauthenticated requests", () => {
    it("protects the Número de envio and its pairing route", () => {
      expect(decideAuthAction("/sender-number", false)).toEqual({ type: "redirect-to-login" });
      expect(decideAuthAction("/api/sender-number", false)).toEqual({ type: "reject-unauthorized" });
      expect(decideAuthAction("/api/sender-number/profile", false)).toEqual({ type: "reject-unauthorized" });
      expect(decideAuthAction("/api/sender-number/profile/picture", false)).toEqual({ type: "reject-unauthorized" });
    });
    it("refuses the Assistente's routes, which reach the model provider, without a login", () => {
      expect(decideAuthAction("/api/assistant", false)).toEqual({ type: "reject-unauthorized" });
      expect(decideAuthAction("/api/assistant/outcome", false)).toEqual({ type: "reject-unauthorized" });
    });
    it("redirects a page request to login", () => {
      expect(decideAuthAction("/", false)).toEqual({
        type: "redirect-to-login",
      });
      expect(decideAuthAction("/campaigns", false)).toEqual({
        type: "redirect-to-login",
      });
    });

    it("rejects an API request with 401 instead of redirecting", () => {
      expect(decideAuthAction("/api/campaigns", false)).toEqual({
        type: "reject-unauthorized",
      });
      expect(decideAuthAction("/api/dashboard/stats", false)).toEqual({
        type: "reject-unauthorized",
      });
    });

    it("does not treat the webhook as a protected API route", () => {
      expect(decideAuthAction("/api/webhooks/evolution", false)).toEqual({
        type: "allow",
      });
    });
  });

  describe("authenticated requests", () => {
    it("allows protected pages", () => {
      expect(decideAuthAction("/", true)).toEqual({ type: "allow" });
      expect(decideAuthAction("/campaigns", true)).toEqual({ type: "allow" });
    });

    it("allows protected API routes", () => {
      expect(decideAuthAction("/api/campaigns", true)).toEqual({
        type: "allow",
      });
    });

    it("bounces an already-logged-in Operator away from the login page", () => {
      expect(decideAuthAction("/login", true)).toEqual({
        type: "redirect-to-home",
      });
    });
  });
});
