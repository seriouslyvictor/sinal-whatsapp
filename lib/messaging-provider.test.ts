import { describe, expect, it } from "vitest";

import { EVOLUTION_CAPABILITIES } from "@/lib/evolution-capabilities";
import { META_CAPABILITIES } from "@/lib/meta-message-sender";
import {
  createMessageSender,
  resolveMessagingProvider,
} from "@/lib/messaging-provider";

// The factory never touches the database, Evolution or Meta until a send happens.
const dependencies = { database: {} as never, evolution: () => ({}) as never, meta: () => ({}) as never };

describe("resolveMessagingProvider", () => {
  it("defaults to evolution when nothing is configured", () => {
    expect(resolveMessagingProvider(undefined)).toBe("evolution");
    expect(resolveMessagingProvider("")).toBe("evolution");
  });

  it("accepts evolution and meta", () => {
    expect(resolveMessagingProvider("evolution")).toBe("evolution");
    expect(resolveMessagingProvider("meta")).toBe("meta");
  });

  it("fails loudly on an unknown provider, naming the valid ones", () => {
    expect(() => resolveMessagingProvider("twilio")).toThrow(
      /Unknown MESSAGING_PROVIDER "twilio".*evolution, meta/,
    );
  });

  it("does not guess at near misses", () => {
    expect(() => resolveMessagingProvider("Evolution")).toThrow(/Unknown MESSAGING_PROVIDER/);
  });
});

describe("createMessageSender", () => {
  it("builds the Evolution adapter, which declares its capabilities", () => {
    const sender = createMessageSender({ MESSAGING_PROVIDER: "evolution" }, dependencies);

    expect(sender.capabilities).toEqual(EVOLUTION_CAPABILITIES);
  });

  it("builds the Meta adapter for meta", () => {
    const sender = createMessageSender({ MESSAGING_PROVIDER: "meta" }, dependencies);

    expect(sender.capabilities).toEqual(META_CAPABILITIES);
  });

  it("selects evolution by default", () => {
    expect(createMessageSender({}, dependencies).capabilities).toEqual(EVOLUTION_CAPABILITIES);
  });

  it("throws for an unknown provider instead of falling back", () => {
    expect(() => createMessageSender({ MESSAGING_PROVIDER: "twilio" }, dependencies)).toThrow(
      /Unknown MESSAGING_PROVIDER "twilio"/,
    );
  });
});
