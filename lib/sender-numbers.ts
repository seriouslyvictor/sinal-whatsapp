import { CampaignStatus, Prisma, type PrismaClient, type SenderNumber } from "@prisma/client";
import { validatePhone } from "@/lib/phone-validator";
import { SenderConnectionError, type ProfileChange, type ProviderProfile, type SenderConnectionAdapter } from "@/lib/sender-connection-adapter";
import type { BeginPairing, ConnectionChallenge, ReleaseNumber, ReleaseResult, SenderNumberView, SenderProfileResult } from "@/types/sender-number";

export const INSTITUTION_SENDER_ID = "institution";
const LEASE_MS = 60_000;
// Local request guard, not a claimed WhatsApp expiry or provider cooldown.
const REGENERATE_GUARD_MS = 10_000;
// Steady-state unchanged checks skip DB writes while checkedAt is within this window.
export const CHECKED_AT_FRESH_MS = 5 * 60_000;
export const CONNECT_NUMBER_MESSAGE = "Conecte o Número de envio antes de criar ou iniciar um Envio.";
// WhatsApp's own limit for the recado.
export const PROFILE_ABOUT_MAX = 139;
export const PROFILE_PICTURE_MAX_BYTES = 2 * 1024 * 1024;

export type SenderNumbersDependencies = {
  database: Pick<PrismaClient, "senderNumber" | "campaign" | "warmUp" | "$transaction">;
  adapter: SenderConnectionAdapter;
  now?: () => Date;
};

export function createSenderNumbers({ database, adapter, now = () => new Date() }: SenderNumbersDependencies) {
  const base = (number: SenderNumber | null): SenderNumberView => ({
    id: number?.id ?? null, state: "disconnected", ready: false,
    phone: number?.phone ?? null, checkedAt: number?.checkedAt?.toISOString() ?? null,
    methods: adapter.methods, generation: number?.generation ?? 0,
    challenge: null, retryAt: number?.retryAt?.toISOString() ?? null, failure: null,
  });

  function failed(number: SenderNumber | null, error: unknown): SenderNumberView {
    const failure = error instanceof SenderConnectionError ? error : adapter.classifyFailure(error);
    const reference = crypto.randomUUID();
    console.warn({ event: "sender_connection_failed", code: failure.code, origin: failure.origin, reference });
    return {
      ...base(number), state: "unknown",
      failure: { code: failure.code, message: failure.message, origin: failure.origin, retryable: failure.retryable, retryAt: number?.retryAt?.toISOString() ?? null, reference },
    };
  }

  // A row never connected belongs to no provider yet, so a new installation can start on any.
  const isOther = (number: SenderNumber) => number.provider !== adapter.provider && !!number.providerAccountId;

  /** A provider with nothing to pair names its number by configuration: keep the row on that one. */
  async function enrol(current: SenderNumber | null): Promise<SenderNumber> {
    const account = await adapter.setup();
    if (current?.provider === adapter.provider && current.providerAccountId === account.providerAccountId) return current;
    const { number, leaseId } = await acquire();
    await database.senderNumber.updateMany({
      where: { id: number.id, leaseId },
      data: { ...account, phone: null, connected: false, checkedAt: null, warmUpRequested: false, generation: { increment: 1 }, leaseId: null, leaseUntil: null },
    });
    return database.senderNumber.findUniqueOrThrow({ where: { id: number.id } });
  }

  async function active() {
    const number = await database.senderNumber.findFirst({ where: { active: true } });
    if (number && isOther(number)) throw new SenderConnectionError("provider_mismatch", "O Número de envio pertence a outra configuração. Informe a referência ao responsável.", "application");
    return adapter.methods.length === 0 ? enrol(number) : number;
  }

  // The provider account was removed outside the app (e.g. deleted in the
  // provider's console). Drop the dead reference so the next pairing sets up a
  // new account; the new generation retires any challenge still on screen.
  async function forget(number: SenderNumber): Promise<SenderNumberView> {
    const updated = await database.senderNumber.updateMany({
      where: { id: number.id, generation: number.generation },
      data: { providerAccountId: null, credentials: {}, connected: false, challenge: Prisma.DbNull, generation: { increment: 1 }, requestId: null, retryAt: null },
    });
    if (!updated.count) throw new SenderConnectionError("superseded", "A conexão mudou. Verifique o estado atual para continuar.", "application", true);
    console.warn({ event: "sender_account_missing", senderNumberId: number.id });
    return { ...base(number), generation: number.generation + 1, retryAt: null };
  }

  async function observe(number: SenderNumber): Promise<SenderNumberView> {
    if (!number.providerAccountId) return base(number);
    let status: Awaited<ReturnType<SenderConnectionAdapter["inspect"]>>;
    try {
      status = await adapter.inspect(number);
    } catch (error) {
      // A missing account can look like rejected credentials or an outage, so
      // only the admin lookup may conclude it is gone. If that lookup fails
      // too, keep the original failure rather than guess.
      if (await adapter.exists(number).catch(() => true)) throw error;
      return forget(number);
    }
    if (status.connected && !status.phone) {
      throw new SenderConnectionError("invalid_response", "Nosso sistema não conseguiu identificar o número conectado. Verifique novamente em instantes.", "adapter", true);
    }
    // Whichever WhatsApp the Operator pairs becomes the Número de envio. Envios
    // stay bound to the phone they were created with (assertReady).
    if (status.connected && number.phone && number.phone !== status.phone) {
      console.info({ event: "sender_number_changed", senderNumberId: number.id });
    }
    const checkedAt = now();
    const stateUnchanged =
      number.connected === status.connected &&
      (!status.connected || (number.phone === status.phone && number.challenge === null));
    const checkFresh =
      number.checkedAt !== null && checkedAt.getTime() - number.checkedAt.getTime() < CHECKED_AT_FRESH_MS;

    if (!stateUnchanged || !checkFresh) {
      const updated = await database.senderNumber.updateMany({
        where: { id: number.id, generation: number.generation },
        data: { connected: status.connected, checkedAt, ...(status.connected ? { phone: status.phone, challenge: Prisma.DbNull } : {}) },
      });
      if (!updated.count) throw new SenderConnectionError("superseded", "A conexão mudou. Verifique o estado atual para continuar.", "application", true);
    }
    // One Warm-up per phone, started the first time it is seen connected; later pairings never change it.
    if (status.connected && status.phone && (!number.connected || number.phone !== status.phone)) {
      await database.warmUp.createMany({ data: [{ phone: status.phone, startedAt: number.warmUpRequested ? checkedAt : null }], skipDuplicates: true });
    }
    return { ...base(number), state: status.connected ? "connected" : "disconnected", ready: status.connected, phone: status.phone ?? number.phone, checkedAt: checkedAt.toISOString() };
  }

  async function inspectWithNumber(): Promise<{ view: SenderNumberView; number: SenderNumber | null }> {
    let number: SenderNumber | null = null;
    try {
      number = await active();
      const view = number ? await observe(number) : base(null);
      return { view, number };
    } catch (error) {
      return { view: failed(number, error), number };
    }
  }

  async function inspect(): Promise<SenderNumberView> {
    return (await inspectWithNumber()).view;
  }

  async function acquire() {
    return database.$transaction(async (transaction) => {
      await transaction.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('sinal:sender-number'))`;
      let number = await transaction.senderNumber.findFirst({ where: { active: true } });
      if (!number) number = await transaction.senderNumber.upsert({ where: { id: INSTITUTION_SENDER_ID }, create: { id: INSTITUTION_SENDER_ID, active: true, provider: adapter.provider }, update: { active: true } });
      if (isOther(number)) throw new SenderConnectionError("provider_mismatch", "O Número de envio pertence a outra configuração.", "application");
      if (number.leaseUntil && number.leaseUntil > now()) throw new SenderConnectionError("busy", "A conexão já está sendo preparada. Aguarde e verifique novamente.", "application", true);
      const leaseId = crypto.randomUUID();
      number = await transaction.senderNumber.update({ where: { id: number.id }, data: { provider: adapter.provider, leaseId, leaseUntil: new Date(now().getTime() + LEASE_MS) } });
      return { number, leaseId };
    });
  }

  async function readChallenge(generation: number): Promise<SenderNumberView> {
    let number: SenderNumber | null = null;
    try {
      number = await active();
      if (!number || number.generation !== generation) throw new SenderConnectionError("superseded", "Este código foi substituído. Verifique a conexão novamente.", "application", true);
      const view = await observe(number);
      if (view.ready) return view;
      if (number.leaseUntil && number.leaseUntil > now()) return { ...view, state: "awaiting" };
      const challenge = number.method === "qr" ? await adapter.readChallenge(number) : number.challenge as ConnectionChallenge | null;
      const current = await database.senderNumber.findUnique({ where: { id: number.id } });
      if (!current || current.generation !== generation) throw new SenderConnectionError("superseded", "Este código foi substituído. Verifique a conexão novamente.", "application", true);
      if (current.connected) return observe(current);
      if (challenge) await database.senderNumber.updateMany({ where: { id: number.id, generation, connected: false }, data: { challenge: { ...challenge } } });
      const expiresAt = challenge?.expiresAt;
      if (expiresAt && new Date(expiresAt) <= now()) throw new SenderConnectionError("expired", "Este código expirou. Gere um novo para continuar.", "adapter", true);
      return { ...view, state: "awaiting", challenge };
    } catch (error) { return failed(number, error); }
  }

  async function begin(input: BeginPairing): Promise<SenderNumberView> {
    let number: SenderNumber | null = null;
    let leaseId: string | null = null;
    try {
      if (!adapter.methods.includes(input.method)) throw new SenderConnectionError("unsupported_method", "Esta forma de conexão não está disponível.", "input");
      if (!/^[\w-]{8,100}$/.test(input.requestId)) throw new SenderConnectionError("invalid_request", "Atualize a tela e tente novamente.", "input");
      let phone: string | undefined;
      if (input.method === "phone_code") {
        const result = validatePhone(input.phone ?? "");
        if (!result.isValid) throw new SenderConnectionError("invalid_phone", "Informe um número de celular válido com DDD.", "input");
        phone = result.normalized;
      }
      ({ number, leaseId } = await acquire());
      let needsSetup = !number.providerAccountId;
      if (!needsSetup) {
        // A 401 alone is not proof an account is missing. The adapter's admin
        // lookup distinguishes revoked credentials from an absent instance.
        needsSetup = !(await adapter.exists(number));
        if (!needsSetup) {
          const view = await observe(number);
          if (view.ready) return view;
        }
      }
      if (number.requestId === input.requestId && !needsSetup) {
        if (number.method !== input.method || (number.requestedPhone ?? undefined) !== phone) throw new SenderConnectionError("request_conflict", "Esta solicitação já foi usada para outro código.", "input");
        return { ...base(number), state: "awaiting", challenge: number.challenge as ConnectionChallenge | null };
      }
      if (number.retryAt && number.retryAt > now()) throw new SenderConnectionError("cooldown", "Aguarde antes de pedir outro código.", "application", true);
      const setup = needsSetup ? await adapter.setup() : {};
      const previousChallenge = number.challenge;
      const updated = await database.senderNumber.updateMany({
        where: { id: number.id, leaseId },
        data: { ...setup, generation: { increment: 1 }, requestId: input.requestId, method: input.method, requestedPhone: phone ?? null, warmUpRequested: input.warmUp ?? true, connected: false, challenge: Prisma.DbNull, retryAt: new Date(now().getTime() + REGENERATE_GUARD_MS) },
      });
      if (!updated.count) throw new SenderConnectionError("superseded", "A conexão mudou. Verifique novamente.", "application", true);
      number = await database.senderNumber.findUniqueOrThrow({ where: { id: number.id } });
      const challenge = await adapter.begin(number, input.method, phone);
      if (challenge && JSON.stringify(previousChallenge) === JSON.stringify(challenge)) throw new SenderConnectionError("not_refreshed", "Ainda não recebemos um código diferente. Aguarde e tente novamente.", "adapter", true);
      const saved = await database.senderNumber.updateMany({ where: { id: number.id, leaseId, generation: number.generation, connected: false }, data: { challenge: challenge ? { ...challenge } : Prisma.DbNull } });
      if (!saved.count) return inspect();
      return { ...base(number), state: "awaiting", challenge };
    } catch (error) {
      return failed(number, error);
    } finally {
      if (number && leaseId) await database.senderNumber.updateMany({ where: { id: number.id, leaseId }, data: { leaseId: null, leaseUntil: null } });
    }
  }

  // Lets the institution pair a different number. Campaigns keep their
  // senderNumberId/senderPhone binding, so a paused one only resumes if the
  // same phone is paired again.
  async function release(input: ReleaseNumber): Promise<ReleaseResult> {
    let number: SenderNumber | null = null;
    let leaseId: string | null = null;
    try {
      ({ number, leaseId } = await acquire());
      if (!number.providerAccountId && !number.phone) return { view: base(number), unlinked: false };
      if (number.phone !== input.phone) throw new SenderConnectionError("number_mismatch", "O Número de envio mudou. Atualize a tela e confira o número antes de desconectar.", "input");
      const sending = await database.campaign.count({ where: { senderNumberId: number.id, status: { in: [CampaignStatus.RUNNING, CampaignStatus.PENDING] } } });
      if (sending) throw new SenderConnectionError("envio_running", sending === 1 ? "Há um Envio em andamento com este número. Pause-o antes de desconectar." : `Há ${sending} Envios em andamento com este número. Pause-os antes de desconectar.`, "input");
      const { unlinked } = await adapter.release(number);
      const released = await database.senderNumber.update({
        where: { id: number.id },
        data: { providerAccountId: null, credentials: {}, phone: null, requestedPhone: null, connected: false, checkedAt: now(), challenge: Prisma.DbNull, generation: { increment: 1 }, requestId: null, method: null, retryAt: null },
      });
      console.info({ event: "sender_number_released", senderNumberId: number.id, unlinked });
      return { view: base(released), unlinked };
    } catch (error) {
      return { view: failed(number, error), unlinked: false };
    } finally {
      if (number && leaseId) await database.senderNumber.updateMany({ where: { id: number.id, leaseId }, data: { leaseId: null, leaseUntil: null } });
    }
  }

  async function assertReadyNumber(expected?: { id: string | null; phone: string | null }): Promise<SenderNumber & { phone: string }> {
    const { view, number } = await inspectWithNumber();
    if (!view.ready || !view.id || !view.phone || !number) throw new SenderConnectionError("number_not_ready", view.failure?.message ?? CONNECT_NUMBER_MESSAGE, view.failure?.origin ?? "input", true);
    if (expected && (expected.id !== view.id || expected.phone !== view.phone)) throw new SenderConnectionError("number_mismatch", "O Número de envio mudou. Crie um novo Envio após conferir o número.", "input");
    return { ...number, phone: view.phone };
  }

  async function assertReady(expected?: { id: string | null; phone: string | null }) {
    const number = await assertReadyNumber(expected);
    return { id: number.id, phone: number.phone };
  }

  async function connectedNumber(): Promise<SenderNumber> {
    const number = await active();
    const view = number && await observe(number);
    if (!number || !view?.ready || !view.phone) throw new SenderConnectionError("number_not_ready", "Conecte o Número de envio para ver e alterar o perfil.", "input", true);
    return { ...number, phone: view.phone };
  }

  function profileFailure(number: SenderNumber | null, error: unknown) {
    const failure = failed(number, error).failure!;
    // The adapter's generic messages talk about pairing; say what failed here.
    if (failure.code === "provider_failure") failure.message = "O WhatsApp não aceitou a alteração do perfil. Tente novamente em instantes.";
    return { profile: null, confirmed: false, failure };
  }

  const profileView = (profile: ProviderProfile) => ({ name: profile.name, about: profile.about, picture: profile.picture?.url ?? null });

  async function readProfile(): Promise<SenderProfileResult> {
    let number: SenderNumber | null = null;
    try {
      number = await connectedNumber();
      return { profile: profileView(await adapter.readProfile(number)), confirmed: true, failure: null };
    } catch (error) { return profileFailure(number, error); }
  }

  function validChange(change: ProfileChange): ProfileChange {
    if (change.field === "picture") {
      if (!change.image.length || change.image.length > PROFILE_PICTURE_MAX_BYTES) throw new SenderConnectionError("invalid_picture", "Escolha uma foto de até 2 MB.", "input");
      return change;
    }
    const value = change.value.trim();
    if (!value) throw new SenderConnectionError("invalid_profile", "Informe o recado.", "input");
    if (value.length > PROFILE_ABOUT_MAX) throw new SenderConnectionError("invalid_profile", `Use no máximo ${PROFILE_ABOUT_MAX} caracteres.`, "input");
    return { field: change.field, value };
  }

  // Reads the profile back after the change: the provider can accept a change
  // that WhatsApp never shows, so `confirmed` reports what recipients will see.
  async function updateProfile(input: ProfileChange): Promise<SenderProfileResult> {
    let number: SenderNumber | null = null;
    try {
      const change = validChange(input);
      number = await connectedNumber();
      const before = change.field === "picture" ? await adapter.readProfile(number).catch(() => null) : null;
      await adapter.updateProfile(number, change);
      const after = await adapter.readProfile(number);
      const confirmed = change.field === "picture"
        ? !!after.picture && after.picture.id !== before?.picture?.id
        : after[change.field] === change.value;
      if (!confirmed) console.warn({ event: "sender_profile_unconfirmed", field: change.field, senderNumberId: number.id });
      return { profile: profileView(after), confirmed, failure: null };
    } catch (error) { return profileFailure(number, error); }
  }

  return { inspect, begin, readChallenge, release, assertReady, assertReadyNumber, readProfile, updateProfile };
}

export type SenderNumbers = ReturnType<typeof createSenderNumbers>;
