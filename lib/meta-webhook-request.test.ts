import { createHmac } from "node:crypto";

import { describe, expect, it, vi } from "vitest";

import { handleMetaHandshake, handleMetaWebhook } from "./meta-webhook-request";
import { CAPTURED_FAILED_130497, OTHER_FIELD } from "./test-support/meta-webhook-fixtures";

const SECRET = "app-secret";

function sign(body: string, secret = SECRET) {
  return `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
}

/** A database that fails the test on any use: nothing must touch it before the signature is checked. */
function untouchableDatabase() {
  return new Proxy({}, { get: () => { throw new Error("database used"); } }) as never;
}

function post(body: string, signature?: string) {
  return new Request("http://localhost/api/webhooks/meta", {
    method: "POST",
    headers: signature ? { "x-hub-signature-256": signature } : {},
    body,
  });
}

describe("handleMetaHandshake", () => {
  const url = (query: string) => new Request(`http://localhost/api/webhooks/meta?${query}`);

  it("echoes the challenge as plain text for the right token", async () => {
    const response = handleMetaHandshake(url("hub.mode=subscribe&hub.verify_token=tok&hub.challenge=1158201444"), { verifyToken: "tok" });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/plain");
    expect(await response.text()).toBe("1158201444");
  });

  it.each([
    ["a wrong token", "hub.mode=subscribe&hub.verify_token=nope&hub.challenge=1", "tok"],
    ["a missing token", "hub.mode=subscribe&hub.challenge=1", "tok"],
    ["another mode", "hub.mode=unsubscribe&hub.verify_token=tok&hub.challenge=1", "tok"],
    ["no challenge", "hub.mode=subscribe&hub.verify_token=tok", "tok"],
    ["no configured token", "hub.mode=subscribe&hub.verify_token=&hub.challenge=1", undefined],
  ])("refuses %s", (_name, query, verifyToken) => {
    expect(handleMetaHandshake(url(query), { verifyToken }).status).toBe(403);
  });
});

describe("handleMetaWebhook signature", () => {
  const body = JSON.stringify(CAPTURED_FAILED_130497);
  const dependencies = { database: untouchableDatabase(), sender: {} as never, appSecret: SECRET };

  it.each([
    ["missing", undefined],
    ["signed with another secret", sign(body, "other")],
    ["without the sha256= prefix", sign(body).slice(7)],
    ["for a different body", sign(body + " ")],
  ])("answers 401 before touching the database when the signature is %s", async (_name, signature) => {
    expect((await handleMetaWebhook(post(body, signature), dependencies)).status).toBe(401);
  });

  it("answers 503 when no app secret is configured", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await handleMetaWebhook(post(body, sign(body)), { ...dependencies, appSecret: undefined })).status).toBe(503);
    error.mockRestore();
  });

  it("answers 200 without touching the database for a signed field we don't read", async () => {
    const other = JSON.stringify(OTHER_FIELD);
    const response = await handleMetaWebhook(post(other, sign(other)), dependencies);
    expect(response.status).toBe(200);
  });

  it("answers 400 for a signed body that isn't JSON", async () => {
    expect((await handleMetaWebhook(post("not json", sign("not json")), dependencies)).status).toBe(400);
  });
});
