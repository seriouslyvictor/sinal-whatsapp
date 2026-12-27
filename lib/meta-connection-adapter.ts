import { MetaGraphError, type MetaCloudAPI } from "@/lib/meta-cloud-api";
import { SenderConnectionError, type SenderConnectionAdapter } from "@/lib/sender-connection-adapter";

/**
 * The Número de envio on Meta's official API. Nothing is paired in the app: the
 * number is registered in WhatsApp Manager and META_PHONE_NUMBER_ID names it,
 * so `methods` is empty and createSenderNumbers enrols it on first use.
 */
export function createMetaConnectionAdapter(getAPI: () => MetaCloudAPI): SenderConnectionAdapter {
  const managedByMeta = () =>
    new SenderConnectionError("managed_by_meta", "Este número é administrado no Gerenciador do WhatsApp. Troque-o por lá e na configuração do aplicativo.", "input");

  return {
    provider: "meta",
    methods: [],
    // The token stays in the environment, never in the database.
    async setup() { return { providerAccountId: getAPI().phoneNumberId, credentials: {} }; },
    async exists() { return true; },
    async inspect() {
      const { status, phone } = await getAPI().phoneNumber();
      return { connected: status === "CONNECTED", phone };
    },
    async begin() { throw managedByMeta(); },
    async readChallenge() { return null; },
    async release() { throw managedByMeta(); },
    async readProfile() {
      const [{ name }, { about, pictureUrl }] = await Promise.all([getAPI().phoneNumber(), getAPI().businessProfile()]);
      return { name, about, picture: pictureUrl ? { id: pictureUrl, url: pictureUrl } : null };
    },
    async updateProfile(_number, change) {
      if (change.field === "picture") throw new SenderConnectionError("unsupported", "Troque a foto no Gerenciador do WhatsApp.", "input");
      await getAPI().setAbout(change.value);
    },
    classifyFailure(error) {
      if (error instanceof SenderConnectionError) return error;
      if (error instanceof MetaGraphError) {
        if (error.httpStatus === 401 || error.httpStatus === 403 || error.code === 190) return new SenderConnectionError("credentials_rejected", "A Meta recusou o acesso deste aplicativo. Informe a referência ao responsável.", "application");
        return new SenderConnectionError("provider_failure", "A Meta não conseguiu responder agora. Tente novamente em instantes.", "whatsapp", true);
      }
      if (error instanceof TypeError || (error instanceof Error && ["TimeoutError", "AbortError"].includes(error.name))) return new SenderConnectionError("unreachable", "A Meta não respondeu. Tente novamente em instantes.", "adapter", true);
      return new SenderConnectionError("configuration", "Falta configurar o acesso à Meta. Informe a referência ao responsável.", "application");
    },
  };
}
