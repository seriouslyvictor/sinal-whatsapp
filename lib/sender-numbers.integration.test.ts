import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import { EvolutionAPI } from "@/lib/evolution-api";
import { createEvolutionConnectionAdapter } from "@/lib/evolution-connection-adapter";
import { offerProfilePicture, takeProfilePicture } from "@/lib/profile-picture-handoff";
import { createSenderNumbers } from "@/lib/sender-numbers";
import { ensureFixtureTemplateId, FIXTURE_CREATED_BY } from "@/lib/test-support/campaign-fixtures";
import { createTestPrismaClient } from "@/lib/test-support/test-prisma";

const database = createTestPrismaClient("sender-numbers");

// HTTP shapes verified against Evolution Go's official instance handler/service:
// 9337afc47e10b86cc896a6f432240e40fee95dd1.
function setup() {
  let connected = false;
  let exists = true;
  let statusFailure = false;
  let account = 0;
  let phone = "5511987654300";
  let now = new Date("2026-10-01T12:00:00Z");
  let passkey = false;
  let qrGate: Promise<void> | null = null;
  let qrStarted: (() => void) | null = null;
  let logoutFailure = false;
  // WhatsApp's view of the profile; `aboutApplies` false models a recado the provider accepts but never shows.
  const profile = { name: "Secretaria", about: "", picture: null as { id: string; bytes: Uint8Array } | null, aboutApplies: true };
  const calls: string[] = [];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const path = new URL(String(input)).pathname;
    calls.push(`${init?.method ?? "GET"} ${path}`);
    // Logout unlinks a logged-in session and refuses otherwise; delete drops the instance.
    if (path === "/instance/logout") {
      if (logoutFailure) return Response.json({ error: "websocket closed" }, { status: 500 });
      if (!connected) return Response.json({ error: "ignoring logout as it was not connected" }, { status: 400 });
      connected = false;
    }
    if (path.startsWith("/instance/delete/")) { exists = false; connected = false; }
    if (path === "/instance/qr" && qrGate) { qrStarted?.(); await qrGate; }
    if (path === "/instance/create") { account++; exists = true; }
    if (path === "/instance/status" && statusFailure) throw new TypeError("fetch failed");
    // Shapes from Evolution Go 9337afc4 pkg/user (see lib/evolution-api.test.ts).
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    if (path === "/user/profileStatus" && profile.aboutApplies) profile.about = body.status;
    // A bare number becomes "+55…@s.whatsapp.net", which WhatsApp never answers.
    if ((path === "/user/info" || path === "/user/avatar") && ![body.number].flat().every(jid => jid === `${phone}@s.whatsapp.net`)) {
      return Response.json({ error: "info query timed out" }, { status: 500 });
    }
    if (path === "/user/profilePicture") {
      // Evolution Go downloads the image (http.Get) before answering.
      const bytes = takeProfilePicture(new URL(body.image).searchParams.get("token"));
      if (!bytes) return Response.json({ error: "failed to fetch image from URL" }, { status: 500 });
      profile.picture = { id: String(Date.now() + Math.random()), bytes };
    }
    if (path === "/user/avatar") {
      if (!profile.picture) return Response.json({ error: "the user has hidden their profile picture from you" }, { status: 500 });
      return Response.json({ message: "success", data: { url: `https://pps.whatsapp.net/v/${profile.picture.id}.jpg`, id: profile.picture.id, type: "image", direct_path: "/v", hash: null } });
    }
    if (path === "/user/info") return Response.json({ message: "success", data: { Users: { [`${phone}@s.whatsapp.net`]: { VerifiedName: null, Status: profile.about, PictureID: profile.picture?.id ?? "", Devices: [], LID: null } } } });
    const payload = path === "/instance/create"
      ? { data: { id: `institution-instance-${account}`, name: "sinal-institution", token: "private-instance-token" } }
      : path === "/instance/status"
        ? { data: { Connected: connected, LoggedIn: connected, JID: connected ? `${phone}@s.whatsapp.net` : "", Name: connected ? profile.name : "" } }
        : path === "/instance/qr"
          ? { data: passkey ? { passkeyStage: "requested", passkeyOpenUrl: "https://unexpected.test/secret" } : { code: "provider-qr-content" } }
          : path === "/instance/pair"
            ? { data: { PairingCode: "ABCD-EFGH" } }
            : path === "/instance/all"
              ? { data: exists ? [{ id: `institution-instance-${account}` }] : [] }
              : { data: "", message: "success" };
    // Evolution Go's auth middleware answers a deleted instance's token this way.
    if (path === "/instance/status" && !exists) return Response.json({ error: "not authorized" }, { status: 401 });
    return Response.json(payload);
  };
  const api = new EvolutionAPI("https://evolution.test", "private-admin-key", fetch);
  const adapter = createEvolutionConnectionAdapter(() => api, () => ({
    webhookUrl: "https://app.test/api/webhooks/evolution?secret=private-webhook-secret",
    subscribe: ["MESSAGE", "READ_RECEIPT"],
  }), image => offerProfilePicture(image, "https://app.test/api/webhooks/evolution"));
  const numbers = createSenderNumbers({ database, adapter, now: () => now });
  return { numbers, calls, profile, failLogout: (value = true) => { logoutFailure = value; }, unlinkOnPhone: () => { connected = false; }, pauseQR: (gate: Promise<void>, started: () => void) => { qrGate = gate; qrStarted = started; }, connect: (number = "5511987654300") => { connected = true; phone = number; }, loseInstance: () => { exists = false; connected = false; }, loseStatus: () => { statusFailure = true; }, requirePasskey: () => { passkey = true; }, wait: () => { now = new Date(now.getTime() + 11_000); } };
}

const RELEASE_CAMPAIGN = "Envio do teste de desconexão";
beforeAll(async () => { await database.campaign.deleteMany({ where: { name: RELEASE_CAMPAIGN } }); await database.senderNumber.deleteMany(); await database.warmUp.deleteMany(); });
afterEach(async () => { await database.campaign.deleteMany({ where: { name: RELEASE_CAMPAIGN } }); await database.senderNumber.deleteMany(); await database.warmUp.deleteMany(); });
afterAll(async () => { await database.$disconnect(); });

describe("Sender Number connection module", () => {
  it("keeps confirmed login ahead of a slow QR response", async () => {
    const { numbers, connect, pauseQR } = setup();
    const first = await numbers.begin({ method: "qr", requestId: crypto.randomUUID() });
    let release!: () => void;
    let started!: () => void;
    const reachedQR = new Promise<void>(resolve => { started = resolve; });
    pauseQR(new Promise<void>(resolve => { release = resolve; }), started);
    const pending = numbers.readChallenge(first.generation);
    await reachedQR;
    connect();
    expect(await numbers.inspect()).toMatchObject({ ready: true });
    release();
    expect(await pending).toMatchObject({ state: "connected", challenge: null });
  });
  it("sets up QR pairing and exposes no provider credentials", async () => {
    const { numbers } = setup();
    const view = await numbers.begin({ method: "qr", requestId: crypto.randomUUID() });
    expect(view).toMatchObject({ state: "awaiting", methods: ["qr", "phone_code"], challenge: { kind: "qr", expiresAt: null } });
    expect(JSON.stringify(view)).not.toMatch(/private-|instanceToken|credentials|providerAccountId/);
    expect(await numbers.inspect()).toMatchObject({ state: "disconnected", ready: false });
  });
  it("offers a phone code and confirms real login, including after reopening", async () => {
    const { numbers, connect } = setup();
    const view = await numbers.begin({ method: "phone_code", phone: "(11) 98765-4300", requestId: crypto.randomUUID() });
    expect(view.challenge).toEqual({ kind: "phone_code", code: "ABCD-EFGH", expiresAt: null });
    await expect(numbers.assertReady()).rejects.toMatchObject({ code: "number_not_ready" });
    connect();
    expect(await numbers.inspect()).toMatchObject({ state: "connected", ready: true, phone: "5511987654300" });
    expect(await numbers.readChallenge(view.generation)).toMatchObject({ state: "connected", challenge: null });
    expect(await numbers.begin({ method: "qr", requestId: crypto.randomUUID() })).toMatchObject({ state: "connected", challenge: null });
  });
  it("repairs a missing provider account in the same Sender Number record", async () => {
    const { numbers, loseInstance, wait, connect } = setup();
    const first = await numbers.begin({ method: "qr", requestId: crypto.randomUUID() });
    loseInstance(); wait();
    const repaired = await numbers.begin({ method: "phone_code", phone: "11987654300", requestId: crypto.randomUUID() });
    expect(repaired).toMatchObject({ id: first.id, generation: first.generation + 1, state: "awaiting", challenge: { kind: "phone_code" } });
    connect();
    expect(await numbers.assertReady()).toEqual({ id: first.id, phone: "5511987654300" });
    expect(await database.senderNumber.count({ where: { active: true } })).toBe(1);
  });
  it("forgets a provider account deleted outside the app, so pairing starts over", async () => {
    const { numbers, loseInstance, connect } = setup();
    const first = await numbers.begin({ method: "qr", requestId: crypto.randomUUID() });
    connect();
    expect(await numbers.inspect()).toMatchObject({ ready: true, phone: "5511987654300" });
    loseInstance();
    expect(await numbers.inspect()).toMatchObject({ id: first.id, state: "disconnected", ready: false, failure: null, retryAt: null, phone: "5511987654300", generation: first.generation + 1 });
    expect(await database.senderNumber.findUniqueOrThrow({ where: { id: first.id! }, select: { providerAccountId: true, connected: true, challenge: true } })).toEqual({ providerAccountId: null, connected: false, challenge: null });
    expect((await numbers.readChallenge(first.generation)).failure?.code).toBe("superseded");
    expect(await numbers.begin({ method: "qr", requestId: crypto.randomUUID() })).toMatchObject({ state: "awaiting", failure: null, challenge: { kind: "qr" } });
    connect();
    expect(await numbers.assertReady()).toEqual({ id: first.id, phone: "5511987654300" });
  });
  it("deduplicates one request and refuses overlapping renewal, then supersedes an old generation", async () => {
    const { numbers, wait } = setup();
    const request = { method: "qr" as const, requestId: crypto.randomUUID() };
    const first = await numbers.begin(request);
    expect(await numbers.begin(request)).toMatchObject({ generation: first.generation, challenge: first.challenge });
    const overlapping = await numbers.begin({ ...request, requestId: crypto.randomUUID() });
    expect(overlapping.failure).toMatchObject({ code: "cooldown", origin: "application", retryable: true });
    wait();
    const renewed = await numbers.begin({ method: "phone_code", phone: "11987654300", requestId: crypto.randomUUID() });
    expect(renewed.generation).toBe(first.generation + 1);
    expect((await numbers.readChallenge(first.generation)).failure?.code).toBe("superseded");
    expect((await numbers.readChallenge(renewed.generation)).challenge?.kind).toBe("phone_code");
  });
  it("keeps status unknown during an outage instead of claiming a confirmed disconnect", async () => {
    const { numbers, connect, loseStatus } = setup();
    await numbers.begin({ method: "qr", requestId: crypto.randomUUID() }); connect();
    const confirmed = await numbers.inspect(); loseStatus();
    expect(await numbers.inspect()).toMatchObject({ state: "unknown", ready: false, phone: confirmed.phone, checkedAt: confirmed.checkedAt, failure: { origin: "adapter", code: "unreachable" } });
    await expect(numbers.assertReady()).rejects.toMatchObject({ code: "number_not_ready" });
  });
  it("takes whichever WhatsApp account was paired as the Número de envio", async () => {
    const { numbers, connect } = setup();
    await numbers.begin({ method: "phone_code", phone: "11987654300", requestId: crypto.randomUUID() });
    connect("5511998877665");
    expect(await numbers.inspect()).toMatchObject({ state: "connected", ready: true, phone: "5511998877665", failure: null });
    expect(await numbers.assertReady()).toMatchObject({ phone: "5511998877665" });
    expect((await database.senderNumber.findFirstOrThrow({ where: { active: true } })).phone).toBe("5511998877665");
  });
  it("serializes simultaneous setup requests and keeps exactly one active Sender Number", async () => {
    const { numbers, pauseQR } = setup();
    // Hold the QR request inside the provider call, lease taken, so the second
    // request always arrives while the first is still in progress.
    let releaseQR!: () => void;
    let qrStarted!: () => void;
    const started = new Promise<void>(resolve => { qrStarted = resolve; });
    pauseQR(new Promise<void>(resolve => { releaseQR = resolve; }), qrStarted);
    const first = numbers.begin({ method: "qr", requestId: crypto.randomUUID() });
    await started;
    const second = await numbers.begin({ method: "phone_code", phone: "11987654300", requestId: crypto.randomUUID() });
    releaseQR();
    const views = [await first, second];
    expect(views.filter(view => view.state === "awaiting")).toHaveLength(1);
    expect(views.filter(view => view.failure?.code === "busy")).toHaveLength(1);
    expect(await database.senderNumber.count({ where: { active: true } })).toBe(1);
    const number = await database.senderNumber.findFirstOrThrow({ where: { active: true } });
    expect(number.generation).toBe(1);
    expect(number.leaseId).toBeNull();
  });
  it("does not claim QR regeneration when the provider returns the same cached code", async () => {
    const { numbers, wait } = setup();
    await numbers.begin({ method: "qr", requestId: crypto.randomUUID() }); wait();
    const view = await numbers.begin({ method: "qr", requestId: crypto.randomUUID() });
    expect(view).toMatchObject({ state: "unknown", challenge: null, failure: { code: "not_refreshed", origin: "adapter", retryable: true } });
  });
  it("explains an unsupported passkey response without exposing the provider URL", async () => {
    const { numbers, requirePasskey } = setup(); requirePasskey();
    const view = await numbers.begin({ method: "qr", requestId: crypto.randomUUID() });
    expect(view).toMatchObject({ state: "unknown", challenge: null, failure: { code: "additional_confirmation", origin: "application", retryable: false } });
    expect(JSON.stringify(view)).not.toContain("unexpected.test");
  });

  it("releases the paired number so a different one can be paired", async () => {
    const { numbers, connect, calls, wait } = setup();
    const first = await numbers.begin({ method: "phone_code", phone: "11987654300", requestId: crypto.randomUUID() });
    connect();
    expect(await numbers.inspect()).toMatchObject({ ready: true, phone: "5511987654300" });
    const released = await numbers.release({ phone: "5511987654300" });
    expect(released).toMatchObject({ unlinked: true, view: { id: first.id, state: "disconnected", ready: false, phone: null, failure: null, generation: first.generation + 1 } });
    expect(calls).toEqual(expect.arrayContaining(["DELETE /instance/logout", "DELETE /instance/delete/institution-instance-1"]));
    expect(await database.senderNumber.findUniqueOrThrow({ where: { id: first.id! }, select: { providerAccountId: true, phone: true, connected: true, leaseId: true } })).toEqual({ providerAccountId: null, phone: null, connected: false, leaseId: null });
    await expect(numbers.assertReady()).rejects.toMatchObject({ code: "number_not_ready" });
    wait();
    expect(await numbers.begin({ method: "phone_code", phone: "11998877665", requestId: crypto.randomUUID() })).toMatchObject({ state: "awaiting", failure: null });
    connect("5511998877665");
    expect(await numbers.assertReady()).toEqual({ id: first.id, phone: "5511998877665" });
    expect(await numbers.release({ phone: "5511998877665" })).toMatchObject({ unlinked: true, view: { phone: null } });
    expect(await numbers.release({ phone: "5511998877665" })).toMatchObject({ unlinked: false, view: { state: "disconnected", failure: null } });
  });
  it("refuses to release while an Envio is sending, or from a screen showing another number", async () => {
    const { numbers, connect, calls } = setup();
    const view = await numbers.begin({ method: "qr", requestId: crypto.randomUUID() });
    connect();
    await numbers.inspect();
    await database.campaign.create({ data: { name: RELEASE_CAMPAIGN, templateId: await ensureFixtureTemplateId(database), createdBy: FIXTURE_CREATED_BY, status: "RUNNING", senderNumberId: view.id, senderPhone: "5511987654300" } });
    expect((await numbers.release({ phone: "5511987654300" })).view.failure).toMatchObject({ code: "envio_running", origin: "input" });
    expect((await numbers.release({ phone: "5511998877665" })).view.failure).toMatchObject({ code: "number_mismatch", origin: "input" });
    expect(calls).not.toContain("DELETE /instance/logout");
    expect(await numbers.assertReady()).toEqual({ id: view.id, phone: "5511987654300" });
    await database.campaign.updateMany({ where: { name: RELEASE_CAMPAIGN }, data: { status: "PAUSED" } });
    expect(await numbers.release({ phone: "5511987654300" })).toMatchObject({ unlinked: true, view: { failure: null } });
    expect(await database.campaign.findFirstOrThrow({ where: { name: RELEASE_CAMPAIGN }, select: { senderNumberId: true, senderPhone: true } })).toEqual({ senderNumberId: view.id, senderPhone: "5511987654300" });
  });
  it("keeps the number when logout fails while the phone is still linked, then retries", async () => {
    const { numbers, connect, calls, failLogout } = setup();
    await numbers.begin({ method: "qr", requestId: crypto.randomUUID() });
    connect();
    await numbers.inspect();
    failLogout();
    expect((await numbers.release({ phone: "5511987654300" })).view).toMatchObject({ state: "unknown", failure: { code: "provider_failure" } });
    expect(calls.some(call => call.startsWith("DELETE /instance/delete/"))).toBe(false);
    expect(await numbers.assertReady()).toMatchObject({ phone: "5511987654300" });
    failLogout(false);
    expect(await numbers.release({ phone: "5511987654300" })).toMatchObject({ unlinked: true, view: { failure: null } });
  });
  it("still releases a number already unlinked on the phone, without claiming it unlinked it", async () => {
    const { numbers, connect, unlinkOnPhone, calls } = setup();
    await numbers.begin({ method: "qr", requestId: crypto.randomUUID() });
    connect();
    await numbers.inspect();
    unlinkOnPhone();
    expect(await numbers.release({ phone: "5511987654300" })).toMatchObject({ unlinked: false, view: { state: "disconnected", phone: null, failure: null } });
    expect(calls).toContain("DELETE /instance/delete/institution-instance-1");
  });
});

describe("Sender Number Warm-up", () => {
  const warmUps = () => database.warmUp.findMany({ orderBy: { phone: "asc" } });

  it("starts the Warm-up when the phone is first seen connected, by default", async () => {
    const { numbers, connect, wait } = setup();
    await numbers.begin({ method: "qr", requestId: crypto.randomUUID() });
    expect(await warmUps()).toEqual([]);
    connect(); wait();
    await numbers.inspect();
    expect(await warmUps()).toEqual([expect.objectContaining({ phone: "5511987654300", startedAt: new Date("2026-10-01T12:00:11Z") })]);
    await numbers.inspect();
    expect(await warmUps()).toHaveLength(1);
  });

  it("records a number paired without Warm-up with no start", async () => {
    const { numbers, connect } = setup();
    await numbers.begin({ method: "qr", requestId: crypto.randomUUID(), warmUp: false });
    connect();
    await numbers.inspect();
    expect(await warmUps()).toEqual([expect.objectContaining({ phone: "5511987654300", startedAt: null })]);
  });

  it("keeps the progress of the same phone when it is paired again with another answer", async () => {
    const { numbers, connect, wait } = setup();
    await numbers.begin({ method: "qr", requestId: crypto.randomUUID(), warmUp: true });
    connect();
    await numbers.inspect();
    const [original] = await warmUps();
    await numbers.release({ phone: "5511987654300" }); wait();
    await numbers.begin({ method: "qr", requestId: crypto.randomUUID(), warmUp: false });
    connect(); wait();
    await numbers.inspect();
    expect(await warmUps()).toEqual([original]);
  });

  it("asks again for a different phone and gives it its own Warm-up", async () => {
    const { numbers, connect, wait } = setup();
    await numbers.begin({ method: "qr", requestId: crypto.randomUUID(), warmUp: true });
    connect();
    await numbers.inspect();
    await numbers.release({ phone: "5511987654300" }); wait();
    await numbers.begin({ method: "qr", requestId: crypto.randomUUID(), warmUp: false });
    connect("5511998877665");
    await numbers.inspect();
    expect(await warmUps()).toEqual([
      expect.objectContaining({ phone: "5511987654300", startedAt: expect.any(Date) }),
      expect.objectContaining({ phone: "5511998877665", startedAt: null }),
    ]);
  });
});

describe("Sender Number profile", () => {
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70]);
  async function connected() {
    const context = setup();
    await context.numbers.begin({ method: "qr", requestId: crypto.randomUUID() });
    context.connect();
    return context;
  }

  it("refuses to read or change the profile before the number is connected", async () => {
    const { numbers, calls } = setup();
    expect(await numbers.readProfile()).toMatchObject({ profile: null, failure: { code: "number_not_ready", origin: "input" } });
    expect(await numbers.updateProfile({ field: "about", value: "Avisos da secretaria" })).toMatchObject({ failure: { code: "number_not_ready" } });
    expect(calls.filter(call => call.includes("/user/"))).toEqual([]);
  });

  it("reads the profile Recipients see, without a picture when none is set", async () => {
    const { numbers, profile } = await connected();
    profile.about = "Avisos da secretaria";
    expect(await numbers.readProfile()).toEqual({ profile: { name: "Secretaria", about: "Avisos da secretaria", picture: null }, confirmed: true, failure: null });
  });

  it("changes the recado, trimmed, and confirms it by reading back", async () => {
    const { numbers } = await connected();
    expect(await numbers.updateProfile({ field: "about", value: "  Atendimento das 8h às 17h " })).toMatchObject({ confirmed: true, failure: null, profile: { name: "Secretaria", about: "Atendimento das 8h às 17h" } });
  });

  it("reports a change the provider accepted but WhatsApp does not show", async () => {
    const { numbers, profile } = await connected();
    profile.aboutApplies = false;
    expect(await numbers.updateProfile({ field: "about", value: "Avisos da secretaria" })).toMatchObject({ confirmed: false, failure: null, profile: { about: null } });
  });

  it("validates WhatsApp's limits before calling the provider", async () => {
    const { numbers, calls } = await connected();
    expect((await numbers.updateProfile({ field: "about", value: "x".repeat(140) })).failure).toMatchObject({ code: "invalid_profile", origin: "input" });
    expect((await numbers.updateProfile({ field: "about", value: "   " })).failure).toMatchObject({ code: "invalid_profile" });
    expect((await numbers.updateProfile({ field: "picture", image: new Uint8Array() })).failure).toMatchObject({ code: "invalid_picture" });
    expect(calls.filter(call => call.includes("/user/profile"))).toEqual([]);
  });

  it("hands the picture to the provider once and withdraws it afterwards", async () => {
    const { numbers, profile, calls } = await connected();
    const result = await numbers.updateProfile({ field: "picture", image: jpeg });
    expect(result).toMatchObject({ confirmed: true, failure: null, profile: { picture: expect.stringMatching(/^https:\/\/pps\.whatsapp\.net\//) } });
    expect(profile.picture?.bytes).toEqual(jpeg);
    expect(calls).toContain("POST /user/profilePicture");
    expect(JSON.stringify(result)).not.toMatch(/private-|token/);
  });
});
