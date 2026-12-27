import type { SenderNumber } from "@prisma/client";
import QRCode from "qrcode";
import { EvolutionAPIError, type EvolutionAPI, type EvolutionConnection, type ConnectInstanceOptions } from "@/lib/evolution-api";
import { SenderConnectionError, type SenderConnectionAdapter } from "@/lib/sender-connection-adapter";

/** Serves a picture at a URL Evolution Go can download; `withdraw` ends the offer. */
export type HostPicture = (image: Uint8Array) => { url: string; withdraw(): void };

export function evolutionCredentials(number: SenderNumber): EvolutionConnection {
  const value = number.credentials;
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new SenderConnectionError("configuration", "Credenciais inválidas.", "application");
  const { instanceId, instanceName, instanceToken } = value;
  if (typeof instanceId !== "string" || typeof instanceName !== "string" || typeof instanceToken !== "string") throw new SenderConnectionError("configuration", "Credenciais inválidas.", "application");
  return { instanceId, instanceName, instanceToken };
}

export function createEvolutionConnectionAdapter(
  getAPI: () => EvolutionAPI,
  connectOptions: () => ConnectInstanceOptions,
  hostPicture: HostPicture = () => { throw new SenderConnectionError("configuration", "Nosso sistema não consegue enviar fotos nesta instalação.", "application"); },
): SenderConnectionAdapter {
  async function qr(number: SenderNumber) {
    try {
      const result = await getAPI().getQRCode(evolutionCredentials(number));
      if (result.passkeyRequired) throw new SenderConnectionError("additional_confirmation", "O WhatsApp pediu uma confirmação que esta instalação ainda não consegue concluir. Informe a referência ao responsável.", "application");
      if (result.base64 && !/^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(result.base64)) throw new SenderConnectionError("invalid_response", "Nosso sistema não conseguiu interpretar o QR code recebido.", "application");
      const image = result.base64 ?? (result.code ? await QRCode.toDataURL(result.code, { width: 300, margin: 2 }) : null);
      return image ? { kind: "qr" as const, image, expiresAt: null } : null;
    } catch (error) {
      // The pinned service uses this exact response while its async client starts.
      if (error instanceof EvolutionAPIError && error.status === 400 && /no QR code available/i.test(error.message)) return null;
      throw error;
    }
  }
  return {
    provider: "evolution", methods: ["qr", "phone_code"],
    async setup() {
      const credentials = await getAPI().createInstance();
      return { providerAccountId: credentials.instanceId, credentials: { ...credentials } };
    },
    async exists(number) { return getAPI().instanceExists(evolutionCredentials(number).instanceId); },
    async inspect(number) {
      const status = await getAPI().getConnectionStatus(evolutionCredentials(number));
      return { connected: status.connected, phone: status.jid?.split("@")[0]?.split(":")[0] || null };
    },
    async begin(number, method, phone) {
      const options = connectOptions(); // Validate webhook configuration before side effects.
      if (method === "phone_code") {
        // /pair starts the client itself; /connect first races on Go 0.7.2.
        const { pairingCode } = await getAPI().getPairingCode(evolutionCredentials(number), phone!);
        if (!pairingCode) throw new SenderConnectionError("invalid_response", "Nosso sistema não conseguiu interpretar a resposta da conexão.", "application");
        await getAPI().configureWebhook(evolutionCredentials(number), options);
        return { kind: "phone_code", code: pairingCode, expiresAt: null };
      }
      await getAPI().connectInstance(evolutionCredentials(number), options);
      return qr(number);
    },
    readChallenge: qr,
    async release(number) {
      if (!number.providerAccountId) return { unlinked: false };
      const credentials = evolutionCredentials(number);
      const api = getAPI();
      if (!(await api.instanceExists(credentials.instanceId))) return { unlinked: false };
      let unlinked = true;
      try {
        await api.logout(credentials);
      } catch (error) {
        // Logout refuses when nothing is logged in. Any other failure could
        // leave the phone linked, so only go on once status shows no session.
        const status = await api.getConnectionStatus(credentials).catch(() => null);
        if (!status || status.connected) throw error;
        unlinked = false;
      }
      // A fresh instance on the next pairing: no stale JID, webhook or device store.
      await api.deleteInstance(credentials);
      return { unlinked };
    },
    async readProfile(number) {
      const api = getAPI();
      const credentials = evolutionCredentials(number);
      if (!number.phone) throw new SenderConnectionError("number_not_ready", "Conecte o Número de envio primeiro.", "input", true);
      const [status, about, picture] = await Promise.all([
        api.getConnectionStatus(credentials),
        api.getAbout(credentials, number.phone),
        // A number without a picture answers 500, like any other failure.
        api.getProfilePicture(credentials, number.phone).catch(() => null),
      ]);
      return { name: status.profileName ?? null, about, picture };
    },
    async updateProfile(number, change) {
      const api = getAPI();
      const credentials = evolutionCredentials(number);
      if (change.field === "about") return api.setAbout(credentials, change.value);
      const offer = hostPicture(change.image);
      try { await api.setProfilePicture(credentials, offer.url); }
      finally { offer.withdraw(); }
    },
    classifyFailure(error) {
      if (error instanceof SenderConnectionError) return error;
      if (error instanceof EvolutionAPIError) {
        if (error.status === 401 || error.status === 403) return new SenderConnectionError("credentials_rejected", "Nosso sistema não conseguiu autorizar a conexão. Informe a referência ao responsável.", "application");
        if (error.status === 429) return new SenderConnectionError("rate_limited", "O serviço de conexão pediu que você aguarde antes de tentar novamente.", "adapter", true);
        return new SenderConnectionError("provider_failure", "Não foi possível concluir a conexão. Ainda não conseguimos confirmar a causa.", "unknown", true);
      }
      if (error instanceof TypeError || (error instanceof Error && ["TimeoutError", "AbortError"].includes(error.name))) return new SenderConnectionError("unreachable", "O serviço de conexão não respondeu. Tente novamente em instantes.", "adapter", true);
      return new SenderConnectionError("configuration", "Nosso sistema não conseguiu iniciar a conexão. Informe a referência ao responsável.", "application");
    },
  };
}
