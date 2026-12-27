"use client";

// The Número de envio's WhatsApp profile (foto, nome, recado): the settings
// section that edits it and the preview of what Recipients see.

import { useRef } from "react";
import { HugeiconsIcon } from "@hugeicons/react";
import { CameraAdd01Icon, CheckmarkCircle02Icon, ImageCropIcon, Loading03Icon, UserIcon } from "@hugeicons/core-free-icons";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { PhotoCropDialog } from "@/components/photo-crop-dialog";
import { SettingsRow, SettingsSection } from "@/components/settings-section";
import { ABOUT_MAX, type SenderProfileState } from "@/hooks/use-sender-profile";
import { formatPhoneForDisplay } from "@/lib/phone-validator";

function initialOf(name: string | null | undefined) {
  return (name ?? "").trim().charAt(0).toUpperCase();
}

export function SenderProfileSection({ state }: { state: SenderProfileState }) {
  const { profile, error, load, about, setAbout, aboutChanged, photo, choosePhoto, cropImage, applyCrop, cancelCrop, adjustPhoto, dirty, saving, save, reset } = state;
  const fileInput = useRef<HTMLInputElement>(null);
  const shown = photo?.preview ?? profile?.picture ?? undefined;

  return (
    <SettingsSection
      title="Perfil no WhatsApp"
      description="O que os Destinatários veem ao receber um aviso."
      footer={profile && <>
        <p aria-live="polite" className="flex min-w-0 items-center gap-2 text-[13px] text-muted-foreground">
          {dirty
            ? <><span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-amber-500" /><span className="truncate">Alterações não salvas</span></>
            : <><HugeiconsIcon icon={CheckmarkCircle02Icon} aria-hidden="true" className="size-4 shrink-0" /><span className="truncate">Perfil em dia</span></>}
        </p>
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button variant="outline" onClick={reset} disabled={!dirty || saving}>Desfazer</Button>
          <Button onClick={() => void save()} disabled={!dirty || saving || (aboutChanged && !about.trim())} className="min-w-[7.5rem]">
            {saving && <HugeiconsIcon icon={Loading03Icon} data-icon="inline-start" className="animate-spin motion-reduce:animate-none" />}
            {saving ? "Salvando…" : "Salvar perfil"}
          </Button>
        </div>
      </>}
    >
      {error && <Alert variant="destructive" role="alert" className="rounded-lg">
        <AlertTitle>Não foi possível concluir</AlertTitle>
        <AlertDescription><p>{error.message}</p>{error.reference && <p className="break-all">Referência: {error.reference}</p>}</AlertDescription>
      </Alert>}
      {!profile ? (error
        ? <div className="p-1.5"><Button variant="outline" onClick={() => void load()}>Tentar novamente</Button></div>
        : <div className="flex flex-col gap-1.5" aria-hidden="true">
          <Skeleton className="h-16 w-full rounded-lg" />
          <Skeleton className="h-14 w-full rounded-lg" />
          <Skeleton className="h-28 w-full rounded-lg" />
        </div>
      ) : <>
        <SettingsRow label="Foto" description="Ajuste o enquadramento depois de escolher. Aparece para todos os contatos." changed={!!photo}>
          <div className="flex items-center gap-3 sm:justify-end">
            <input ref={fileInput} type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" tabIndex={-1} aria-hidden="true" onChange={event => { choosePhoto(event.target.files?.[0]); event.target.value = ""; }} />
            <Avatar className="size-10">
              {shown && <AvatarImage src={shown} alt={photo ? "Prévia da nova foto" : "Foto atual do Número de envio"} />}
              <AvatarFallback>{initialOf(profile.name) || <HugeiconsIcon icon={UserIcon} aria-hidden="true" />}</AvatarFallback>
            </Avatar>
            {photo && <Button size="sm" variant="ghost" onClick={adjustPhoto} disabled={saving}>
              <HugeiconsIcon icon={ImageCropIcon} data-icon="inline-start" />
              Ajustar
            </Button>}
            <Button size="sm" variant="outline" onClick={() => fileInput.current?.click()} disabled={saving}>
              <HugeiconsIcon icon={CameraAdd01Icon} data-icon="inline-start" />
              {profile.picture || photo ? "Trocar foto" : "Escolher foto"}
            </Button>
          </div>
          <PhotoCropDialog image={cropImage} onConfirm={applyCrop} onCancel={cancelCrop} />
        </SettingsRow>
        <SettingsRow label="Nome" description="Para mudar o nome, use o app WhatsApp Business no celular.">
          <p className="text-sm sm:text-right">{profile.name ?? <span className="text-muted-foreground">Sem nome</span>}</p>
        </SettingsRow>
        <SettingsRow id="profile-about" label="Recado" description="Uma linha curta abaixo do nome, como o horário de atendimento." changed={aboutChanged} align="start">
          <Textarea id="profile-about" value={about} maxLength={ABOUT_MAX} onChange={event => setAbout(event.target.value)} disabled={saving} rows={3} aria-describedby="profile-about-hint profile-about-count" placeholder="Ex.: da equipe. Atendimento das 8h às 17h." className="resize-none" />
          <p id="profile-about-count" className="mt-1.5 text-right text-xs text-muted-foreground"><span className="tabular-nums">{about.length}</span> de <span className="tabular-nums">{ABOUT_MAX}</span> caracteres</p>
        </SettingsRow>
      </>}
    </SettingsSection>
  );
}

/** The contact as Recipients see it in WhatsApp, including unsaved edits. */
export function SenderProfilePreview({ state, phone }: { state: SenderProfileState; phone: string | null }) {
  const { profile, about, photo, dirty } = state;
  const shown = photo?.preview ?? profile?.picture ?? undefined;
  const recado = about.trim();

  return (
    <aside aria-label="Prévia do perfil" className="overflow-hidden rounded-xl border border-border bg-card text-card-foreground">
      <header className="bg-muted/50 px-4 py-3">
        <h2 className="text-sm font-medium">Como aparece no WhatsApp</h2>
        <p className="mt-0.5 text-[13px] text-muted-foreground">{dirty ? "Com as alterações ainda não salvas." : "Dados do contato para os Destinatários."}</p>
      </header>
      {!profile ? <div className="flex flex-col items-center gap-3 p-6" aria-hidden="true">
        <Skeleton className="size-24 rounded-full" /><Skeleton className="h-5 w-32" /><Skeleton className="h-4 w-40" />
      </div> : <div className="flex flex-col items-center gap-1 px-4 pt-6 pb-4 text-center">
        <Avatar className="mb-3 size-24">
          {shown && <AvatarImage src={shown} alt="" />}
          <AvatarFallback className="text-3xl">{initialOf(profile.name) || <HugeiconsIcon icon={UserIcon} aria-hidden="true" />}</AvatarFallback>
        </Avatar>
        <p className="text-lg font-medium">{profile.name ?? "Sem nome"}</p>
        {phone && <p className="text-sm text-muted-foreground tabular-nums">{formatPhoneForDisplay(phone)}</p>}
        <div className="mt-4 w-full rounded-lg bg-muted/40 px-3 py-2.5 text-left">
          <p className="text-[11px] font-medium tracking-[0.08em] text-muted-foreground uppercase">Recado</p>
          <p className="mt-0.5 text-sm break-words">{recado || <span className="text-muted-foreground">Sem recado</span>}</p>
        </div>
      </div>}
    </aside>
  );
}
