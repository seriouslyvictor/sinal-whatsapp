"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "@/components/feedback/toast";
import { toProfileJpeg, type CropArea } from "@/lib/profile-picture-crop";
import type { SenderProfile, SenderProfileResult } from "@/types/sender-number";

// WhatsApp's limit; the server checks it too (lib/sender-numbers.ts).
export const ABOUT_MAX = 139;
const UNCONFIRMED = "O WhatsApp recebeu a alteração, mas ainda não a mostra. Confira de novo em alguns minutos.";

async function call(input: string, init?: RequestInit): Promise<SenderProfileResult> {
  const response = await fetch(input, { cache: "no-store", ...init, signal: AbortSignal.timeout(45_000) });
  const data = await response.json().catch(() => null);
  if (data && "profile" in data) return data as SenderProfileResult;
  throw new Error(data?.error ?? "Não foi possível acessar o perfil agora. Tente novamente.");
}

export type ProfileError = { message: string; reference?: string };
type Original = { file: File; url: string };

/**
 * The Número de envio's WhatsApp profile and its unsaved edits. A new photo and
 * a new recado are saved together; each is read back to confirm what Recipients see.
 */
export function useSenderProfile(enabled: boolean) {
  const [profile, setProfile] = useState<SenderProfile | null>(null);
  const [error, setError] = useState<ProfileError | null>(null);
  const [about, setAbout] = useState("");
  const [photo, setPhoto] = useState<{ blob: Blob; preview: string } | null>(null);
  // `source`: the original of the unsaved photo, kept so it can be adjusted again.
  // `pick`: the photo open in the crop dialog (a new one, or `source` again).
  const [source, setSource] = useState<Original | null>(null);
  const [pick, setPick] = useState<Original | null>(null);
  const [saving, setSaving] = useState(false);

  const apply = useCallback((result: SenderProfileResult) => {
    if (result.failure) { setError({ message: result.failure.message, reference: result.failure.reference }); return false; }
    setError(null);
    if (result.profile) { setProfile(result.profile); setAbout(result.profile.about ?? ""); }
    return true;
  }, []);

  const load = useCallback(async () => {
    try { apply(await call("/api/sender-number/profile")); }
    catch (cause) { setError({ message: cause instanceof Error ? cause.message : "Não foi possível acessar o perfil agora." }); }
  }, [apply]);

  useEffect(() => {
    if (enabled) void load();
    else { setProfile(null); setError(null); setPhoto(null); setSource(null); setPick(null); }
  }, [enabled, load]);
  useEffect(() => () => { if (photo) URL.revokeObjectURL(photo.preview); }, [photo]);
  useEffect(() => () => { if (source) URL.revokeObjectURL(source.url); }, [source]);

  const aboutChanged = !!profile && about.trim() !== (profile.about ?? "");
  const dirty = aboutChanged || !!photo;

  /** Opens the crop dialog for a newly chosen photo. */
  function choosePhoto(file: File | undefined) {
    if (!file) return;
    if (!file.type.startsWith("image/")) { setError({ message: "Escolha uma foto JPG ou PNG." }); return; }
    setError(null);
    setPick({ file, url: URL.createObjectURL(file) });
  }

  async function applyCrop(area: CropArea) {
    if (!pick) return;
    try {
      const blob = await toProfileJpeg(pick.file, area);
      setPhoto({ blob, preview: URL.createObjectURL(blob) });
      setSource(pick);
    } catch {
      setError({ message: "Não foi possível abrir esta imagem. Escolha uma foto JPG ou PNG." });
      if (pick !== source) URL.revokeObjectURL(pick.url);
    }
    setPick(null);
  }

  /** Closes the dialog; the unsaved photo, if any, stays as it was. */
  function cancelCrop() {
    if (pick && pick !== source) URL.revokeObjectURL(pick.url);
    setPick(null);
  }

  function reset() {
    setPhoto(null);
    setSource(null);
    setAbout(profile?.about ?? "");
  }

  async function save() {
    if (!dirty) return;
    setSaving(true);
    let unconfirmed = false;
    try {
      if (photo) {
        const result = await call("/api/sender-number/profile/picture", { method: "POST", headers: { "Content-Type": "image/jpeg" }, body: photo.blob });
        if (!apply(result)) return;
        setPhoto(null);
        setSource(null);
        unconfirmed ||= !result.confirmed;
      }
      if (aboutChanged) {
        const result = await call("/api/sender-number/profile", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ field: "about", value: about }) });
        if (!apply(result)) return;
        unconfirmed ||= !result.confirmed;
      }
      if (unconfirmed) toast("Alteração enviada", { description: UNCONFIRMED });
      else toast.success("Perfil atualizado");
    } catch (cause) { setError({ message: cause instanceof Error ? cause.message : "Não foi possível salvar agora." }); }
    finally { setSaving(false); }
  }

  return {
    profile, error, load, about, setAbout, aboutChanged, dirty, saving, save, reset,
    photo, choosePhoto, cropImage: pick?.url ?? null, applyCrop, cancelCrop, adjustPhoto: () => setPick(source),
  };
}

export type SenderProfileState = ReturnType<typeof useSenderProfile>;
