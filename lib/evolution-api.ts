import { asRecordOrEmpty, nonEmptyString } from "@/lib/json-guards";
import { imageFileName, type MessageImage } from "@/lib/message-image";

const DEMO_INSTANCE_PREFIX = "sinal-";

export interface EvolutionConnection {
  instanceName: string;
  instanceId: string;
  instanceToken: string;
}

export interface ConnectInstanceOptions {
  webhookUrl?: string;
  subscribe?: string[];
}

export interface EvolutionQRCode {
  code?: string;
  base64?: string;
  passkeyRequired?: boolean;
}

export interface EvolutionConnectionStatus {
  connected: boolean;
  jid?: string;
  profileName?: string;
  status?: string;
}

type Fetch = typeof globalThis.fetch;
type RandomUUID = () => string;
type RandomBytes = (length: number) => Uint8Array;
type MessageIdFactory = () => string;
export type PersistProviderMessageId = (messageId: string) => Promise<void>;

const EVOLUTION_MESSAGE_ID_PATTERN = /^3EB0[0-9A-F]{18}$/;

function secureRandomBytes(length: number): Uint8Array {
  return crypto.getRandomValues(new Uint8Array(length));
}

export function createEvolutionMessageId(
  randomBytes: RandomBytes = secureRandomBytes,
): string {
  return `3EB0${Array.from(randomBytes(9), (byte) =>
    byte.toString(16).padStart(2, "0"),
  )
    .join("")
    .toUpperCase()}`;
}

export class EvolutionAPIError extends Error {
  constructor(
    readonly status: number,
    details: string,
  ) {
    super(`Evolution Go error (${status}): ${details}`);
    this.name = "EvolutionAPIError";
  }
}

export function createDemoInstanceName(
  randomUUID: RandomUUID = () => crypto.randomUUID(),
): string {
  return `${DEMO_INSTANCE_PREFIX}${randomUUID()}`;
}

/**
 * /user/info and /user/avatar need a full JID. Given a bare number, Evolution
 * Go builds "+55…@s.whatsapp.net", which WhatsApp never answers.
 */
function userJid(phone: string): string {
  return `${phone}@s.whatsapp.net`;
}

export function assertDemoInstanceTarget(
  connection: EvolutionConnection,
  targetInstanceId: string,
): void {
  if (!connection.instanceName.startsWith(DEMO_INSTANCE_PREFIX)) {
    throw new Error(
      `Refusing to target non-demo Evolution instance ${connection.instanceName}`,
    );
  }
  if (connection.instanceId !== targetInstanceId) {
    throw new Error(
      `Refusing to target Evolution instance ${targetInstanceId}; the demo owns ${connection.instanceId}`,
    );
  }
}

export class EvolutionAPI {
  private readonly baseUrl: string;
  private readonly adminKey: string;
  private readonly fetch: Fetch;
  private readonly createMessageId: MessageIdFactory;

  constructor(
    baseUrl?: string,
    adminKey?: string,
    fetchImpl: Fetch = globalThis.fetch,
    messageIdFactory: MessageIdFactory = createEvolutionMessageId,
  ) {
    this.baseUrl = (baseUrl || process.env.EVOLUTION_API_URL || "").replace(/\/+$/, "");
    this.adminKey = adminKey || process.env.EVOLUTION_API_KEY || "";
    this.fetch = fetchImpl;
    this.createMessageId = messageIdFactory;

    if (!this.baseUrl || !this.adminKey) {
      throw new Error(
        "Evolution Go configuration missing. Set EVOLUTION_API_URL and EVOLUTION_API_KEY.",
      );
    }
  }

  private async request<T>(
    endpoint: string,
    options: RequestInit,
    credential?: EvolutionConnection,
  ): Promise<T> {
    const response = await this.fetch(`${this.baseUrl}${endpoint}`, {
      ...options,
      signal: options.signal ?? AbortSignal.timeout(10_000),
      headers: credential
        ? {
            // A multipart body needs fetch to set its own type, with the boundary.
            ...(options.body instanceof FormData ? {} : { "Content-Type": "application/json" }),
            apikey: credential.instanceToken,
            instanceId: credential.instanceId,
            ...options.headers,
          }
        : options.headers,
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new EvolutionAPIError(response.status, errorText);
    }

    return (await response.json()) as T;
  }

  async createInstance(
    instanceName = createDemoInstanceName(),
    instanceToken = crypto.randomUUID(),
  ): Promise<EvolutionConnection> {
    const payload = await this.request<unknown>("/instance/create", {
      method: "POST",
      headers: { "Content-Type": "application/json", apikey: this.adminKey },
      body: JSON.stringify({ name: instanceName, token: instanceToken }),
    });
    const data = asRecordOrEmpty(asRecordOrEmpty(payload).data ?? asRecordOrEmpty(payload).instance);
    const instanceId = nonEmptyString(data.id ?? data.instanceId);
    const returnedToken = nonEmptyString(data.token ?? asRecordOrEmpty(asRecordOrEmpty(payload).hash).apikey);
    const responseName = nonEmptyString(data.name ?? data.instanceName) ?? instanceName;

    if (!instanceId || !returnedToken) {
      throw new Error("Evolution Go create response did not include an instance id and token");
    }

    return { instanceName: responseName, instanceId, instanceToken: returnedToken };
  }

  async deleteInstance(
    connection: EvolutionConnection,
    targetInstanceId = connection.instanceId,
  ): Promise<{ message?: string }> {
    assertDemoInstanceTarget(connection, targetInstanceId);
    return this.request(`/instance/delete/${encodeURIComponent(targetInstanceId)}`, {
      method: "DELETE",
      headers: { apikey: this.adminKey },
    });
  }

  async instanceExists(instanceId: string): Promise<boolean> {
    const payload = await this.request<unknown>("/instance/all", {
      method: "GET",
      headers: { apikey: this.adminKey },
    });
    const root = asRecordOrEmpty(payload);
    const instances = Array.isArray(root.data)
      ? root.data
      : Array.isArray(payload)
        ? payload
        : null;
    if (!instances) throw new Error("Evolution instance list did not include an array");
    return instances.some((instance) => nonEmptyString(asRecordOrEmpty(instance).id) === instanceId);
  }

  async connectInstance(
    connection: EvolutionConnection,
    options: ConnectInstanceOptions = {},
  ): Promise<unknown> {
    return this.request(
      "/instance/connect",
      {
        method: "POST",
        body: JSON.stringify({ ...options, immediate: true }),
      },
      connection,
    );
  }

  async getQRCode(connection: EvolutionConnection): Promise<EvolutionQRCode> {
    const payload = await this.request<unknown>(
      "/instance/qr",
      { method: "GET" },
      connection,
    );
    const root = asRecordOrEmpty(payload);
    const data = asRecordOrEmpty(root.data);
    const providerQRCode = nonEmptyString(data.qrcode ?? root.qrcode);
    const nativeImage = providerQRCode?.startsWith("data:image/")
      ? providerQRCode
      : nonEmptyString(data.base64 ?? root.base64);
    return {
      code: nonEmptyString(data.code ?? root.code) ?? (nativeImage ? undefined : providerQRCode),
      base64: nativeImage,
      ...(nonEmptyString(data.passkeyStage ?? root.passkeyStage) ? { passkeyRequired: true } : {}),
    };
  }

  /** After /pair has started its client, /connect updates its webhook settings. */
  async configureWebhook(connection: EvolutionConnection, options: ConnectInstanceOptions) {
    await this.connectInstance(connection, options);
  }

  async getPairingCode(
    connection: EvolutionConnection,
    phone: string,
  ): Promise<{ pairingCode?: string }> {
    const payload = await this.request<unknown>(
      "/instance/pair",
      { method: "POST", body: JSON.stringify({ phone }) },
      connection,
    );
    const root = asRecordOrEmpty(payload);
    const data = asRecordOrEmpty(root.data);
    return {
      pairingCode: nonEmptyString(data.PairingCode ?? data.pairingCode ?? data.code ?? root.pairingCode),
    };
  }

  /**
   * Unlinks this device from the phone (whatsmeow Logout). Not /disconnect,
   * which only drops the socket and leaves the phone linked. Evolution Go
   * answers 400 when no session is logged in.
   */
  async logout(connection: EvolutionConnection): Promise<void> {
    await this.request("/instance/logout", { method: "DELETE" }, connection);
  }

  async getConnectionStatus(
    connection: EvolutionConnection,
  ): Promise<EvolutionConnectionStatus> {
    const payload = await this.request<unknown>(
      "/instance/status",
      { method: "GET" },
      connection,
    );
    const root = asRecordOrEmpty(payload);
    const data = asRecordOrEmpty(root.data);
    const status = nonEmptyString(data.status ?? root.status);
    const transportConnected = data.Connected ?? data.connected ?? root.Connected ?? root.connected;
    const loggedIn = data.LoggedIn ?? data.loggedIn ?? root.LoggedIn ?? root.loggedIn;
    if (typeof transportConnected !== "boolean" || typeof loggedIn !== "boolean") throw new Error("Evolution status did not include transport and login state");
    const connected = transportConnected && loggedIn;
    const name = nonEmptyString(data.Name ?? data.name ?? root.Name ?? root.name);
    const statusJid = nonEmptyString(
      data.JID ??
        data.Jid ??
        data.jid ??
        data.myJid ??
        root.JID ??
        root.Jid ??
        root.jid ??
        root.myJid,
    );
    // Evolution Go's status never serializes the JID (StatusStruct.myJid is
    // unexported); the stored instance carries it, behind the admin key.
    const jid = statusJid ?? (connected ? await this.instanceJid(connection.instanceId) : undefined);
    return {
      connected,
      ...(jid ? { jid } : {}),
      ...(name ? { profileName: name } : {}),
      status: status ?? (connected ? "connected" : "close"),
    };
  }

  private async instanceJid(instanceId: string): Promise<string | undefined> {
    const payload = await this.request<unknown>(`/instance/info/${encodeURIComponent(instanceId)}`, {
      method: "GET",
      headers: { apikey: this.adminKey },
    });
    return nonEmptyString(asRecordOrEmpty(asRecordOrEmpty(payload).data).jid);
  }

  /**
   * The account's own recado (WhatsApp "about"). /user/info answers
   * `data.Users` keyed by JID, each with an untagged `Status` field.
   */
  async getAbout(connection: EvolutionConnection, phone: string): Promise<string | null> {
    const payload = await this.request<unknown>(
      "/user/info",
      { method: "POST", body: JSON.stringify({ number: [userJid(phone)] }) },
      connection,
    );
    const users = asRecordOrEmpty(asRecordOrEmpty(asRecordOrEmpty(payload).data).Users);
    const user = Object.entries(users).find(([jid]) => jid.split("@")[0]?.split(":")[0] === phone)?.[1];
    // An account without a recado answers " ".
    return nonEmptyString(asRecordOrEmpty(user).Status)?.trim() || null;
  }

  /**
   * The account's own profile picture. Evolution Go answers 500 when none is
   * set (whatsmeow's ErrProfilePictureNotSet), which cannot be told apart from
   * other failures, so callers treat a failure here as "no picture".
   */
  async getProfilePicture(
    connection: EvolutionConnection,
    phone: string,
  ): Promise<{ id: string; url: string } | null> {
    const payload = await this.request<unknown>(
      "/user/avatar",
      { method: "POST", body: JSON.stringify({ number: userJid(phone), preview: false }) },
      connection,
    );
    const data = asRecordOrEmpty(asRecordOrEmpty(payload).data);
    const id = nonEmptyString(data.id);
    const url = nonEmptyString(data.url);
    return id && url ? { id, url } : null;
  }

  // No setProfileName: Evolution Go's /user/profileName calls SetGroupName on an
  // empty JID, which WhatsApp never answers (500 after 75s, seen 2026-10-07).
  // The name is changed in the WhatsApp Business app on the phone.
  async setAbout(connection: EvolutionConnection, about: string): Promise<void> {
    await this.request("/user/profileStatus", { method: "POST", body: JSON.stringify({ status: about }) }, connection);
  }

  /** Evolution Go downloads `imageUrl` itself (http.Get); a data: URL is not accepted. */
  async setProfilePicture(connection: EvolutionConnection, imageUrl: string): Promise<void> {
    await this.request(
      "/user/profilePicture",
      // Evolution Go fetches the image before answering.
      { method: "POST", body: JSON.stringify({ image: imageUrl }), signal: AbortSignal.timeout(30_000) },
      connection,
    );
  }

  private messageIdFrom(payload: unknown): string {
    const root = asRecordOrEmpty(payload);
    const data = asRecordOrEmpty(root.data);
    const info = asRecordOrEmpty(data.Info ?? data.info);
    const returnedMessageId = nonEmptyString(info.ID ?? info.id ?? data.messageId ?? root.messageId);
    if (!returnedMessageId) {
      throw new Error("Evolution Go send response did not include data.Info.ID");
    }
    return returnedMessageId;
  }

  /**
   * Sends text with up to three quick-reply buttons and returns the id
   * Evolution Go generated: /send/button accepts no pre-assigned id. Title and
   * footer are required by the handler; a reply-only message shows the footer
   * but not the title.
   */
  async sendReplyButtons(
    connection: EvolutionConnection,
    number: string,
    message: { title: string; description: string; footer: string; buttons: readonly { id: string; label: string }[] },
  ): Promise<string> {
    const payload = await this.request<unknown>(
      "/send/button",
      {
        method: "POST",
        body: JSON.stringify({
          number,
          title: message.title,
          description: message.description,
          footer: message.footer,
          buttons: message.buttons.map((button) => ({ type: "reply", displayText: button.label, id: button.id })),
        }),
      },
      connection,
    );
    return this.messageIdFrom(payload);
  }

  /**
   * Which of `numbers` have no WhatsApp. POST /user/check {number: [...]}
   * answers {data: {Users: [{Query, IsInWhatsapp, ...}]}}, in its own order,
   * each Query echoing the number as "+<digits>@s.whatsapp.net"
   * (evolution-go@9337afc pkg/user/service/user_service.go CheckUser; captured 2026-10-28).
   */
  async findWithoutWhatsApp(connection: EvolutionConnection, numbers: readonly string[]): Promise<Set<string>> {
    const payload = await this.request<{ data?: { Users?: { Query?: string; IsInWhatsapp?: boolean }[] } }>(
      "/user/check",
      { method: "POST", body: JSON.stringify({ number: numbers }) },
      connection,
    );
    const asked = new Set(numbers);
    const without = new Set<string>();
    for (const user of payload.data?.Users ?? []) {
      const number = (user.Query ?? "").split("@")[0].replace(/\D/g, "");
      if (user.IsInWhatsapp === false && asked.has(number)) without.add(number);
    }
    return without;
  }

  /**
   * Shows "digitando…" to `number` for `seconds`. POST /message/presence with
   * state "composing" and `delay` in milliseconds: Evolution Go refreshes the
   * indicator every 5 s (capped at 60 s), sends "paused", and only then
   * answers, so this call itself lasts `seconds`. Body is ChatPresenceStruct
   * {number, state, isAudio, delay}; the handler requires number and state
   * (evolution-go@9337afc: pkg/message/handler/message_handler.go ChatPresence,
   * pkg/message/service/message_service.go ChatPresenceStruct and ChatPresence).
   */
  async showTyping(connection: EvolutionConnection, number: string, seconds: number): Promise<void> {
    const delay = Math.round(seconds * 1000);
    await this.request(
      "/message/presence",
      {
        method: "POST",
        body: JSON.stringify({ number, state: "composing", isAudio: false, delay }),
        // The server holds the request for the whole delay.
        signal: AbortSignal.timeout(delay + 10_000),
      },
      connection,
    );
  }

  private async sendText(
    connection: EvolutionConnection,
    number: string,
    message: string,
    messageId?: string,
  ): Promise<string> {
    const payload = await this.request<unknown>(
      "/send/text",
      {
        method: "POST",
        body: JSON.stringify({
          number,
          text: message,
          ...(messageId ? { id: messageId } : {}),
        }),
      },
      connection,
    );
    return this.messageIdFrom(payload);
  }

  /** Picks our own message id and persists it before `send` goes out, so a retry can reuse it. */
  private async sendWithNewId(
    persistProviderMessageId: PersistProviderMessageId,
    send: (messageId: string) => Promise<string>,
  ): Promise<string> {
    const messageId = this.createMessageId();
    if (!EVOLUTION_MESSAGE_ID_PATTERN.test(messageId)) {
      throw new Error("Evolution message id factory returned an invalid WhatsApp message id");
    }
    await persistProviderMessageId(messageId);
    return this.sendWithId(messageId, send);
  }

  /** Sends under an id we chose and checks Evolution Go echoed it. */
  private async sendWithId(
    messageId: string,
    send: (messageId: string) => Promise<string>,
  ): Promise<string> {
    if (!EVOLUTION_MESSAGE_ID_PATTERN.test(messageId)) {
      throw new Error(`"${messageId}" is not a valid WhatsApp message id`);
    }
    const returnedMessageId = await send(messageId);
    if (returnedMessageId !== messageId) {
      throw new Error(
        `Evolution Go returned message id ${returnedMessageId} instead of preassigned id ${messageId}`,
      );
    }
    return returnedMessageId;
  }

  async sendTrackedText(
    connection: EvolutionConnection,
    number: string,
    message: string,
    persistProviderMessageId: PersistProviderMessageId,
  ): Promise<string> {
    return this.sendWithNewId(persistProviderMessageId, (id) => this.sendText(connection, number, message, id));
  }

  async sendTrackedTextWithId(
    connection: EvolutionConnection,
    number: string,
    message: string,
    messageId: string,
  ): Promise<string> {
    return this.sendWithId(messageId, (id) => this.sendText(connection, number, message, id));
  }

  /**
   * Sends an image with `caption` through /send/media as a multipart upload
   *. Like /send/text it accepts our message id,
   * so a retry reuses it. Evolution Go sniffs the bytes, not the content type.
   */
  private async sendImage(
    connection: EvolutionConnection,
    number: string,
    image: MessageImage,
    caption: string,
    messageId: string,
  ): Promise<string> {
    const form = new FormData();
    form.set("number", number);
    form.set("type", "image");
    form.set("caption", caption);
    form.set("id", messageId);
    form.set("file", new Blob([image.bytes as BlobPart], { type: image.contentType }), imageFileName(image.contentType));
    // The upload can be several MB over a slow link, and the call waits for WhatsApp.
    const payload = await this.request<unknown>(
      "/send/media",
      { method: "POST", body: form, signal: AbortSignal.timeout(60_000) },
      connection,
    );
    return this.messageIdFrom(payload);
  }

  async sendTrackedImage(
    connection: EvolutionConnection,
    number: string,
    image: MessageImage,
    caption: string,
    persistProviderMessageId: PersistProviderMessageId,
  ): Promise<string> {
    return this.sendWithNewId(persistProviderMessageId, (id) => this.sendImage(connection, number, image, caption, id));
  }

  async sendTrackedImageWithId(
    connection: EvolutionConnection,
    number: string,
    image: MessageImage,
    caption: string,
    messageId: string,
  ): Promise<string> {
    return this.sendWithId(messageId, (id) => this.sendImage(connection, number, image, caption, id));
  }

  async sendUntrackedText(
    connection: EvolutionConnection,
    number: string,
    message: string,
  ): Promise<string> {
    return this.sendText(connection, number, message);
  }

  async checkHealth(): Promise<boolean> {
    const response = await this.fetch(`${this.baseUrl}/server/ok`, { method: "GET", signal: AbortSignal.timeout(10_000) });
    return response.ok;
  }
}

let evolutionAPI: EvolutionAPI | null = null;

export function getEvolutionAPI(): EvolutionAPI {
  evolutionAPI ??= new EvolutionAPI();
  return evolutionAPI;
}
