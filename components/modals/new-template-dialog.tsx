"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ImagePlus, Loader2 } from "lucide-react";
import { cn } from "cn";
import { SuccessCheck } from "@/components/feedback/success-check";
import { MessageBubble } from "@/components/envio/message-bubble";
import { Banner } from "@/components/feedback/banner";
import { toast } from "@/components/feedback/toast";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

import {
  fieldBorder,
  fieldClass,
  focusRing,
  primaryButton,
  secondaryButton,
} from "@/components/templates/frame";
import {
  validateTemplateDraft,
  TEMPLATE_BODY_MAX_LENGTH,
  type TemplateRuleViolation,
} from "@/lib/template-rules";
import {
  DEFAULT_TEMPLATE_TOPIC,
  TEMPLATE_TOPICS,
  isTemplateTopic,
  type TemplateTopic,
} from "@/lib/template-topics";
import {
  chooseImageLabel,
  clearImagePick,
  currentImagePick,
  imageBlocksSave,
  imageFromPick,
  IMAGE_INPUT_ACCEPT,
  imagePickError,
  imagePreview,
  NO_IMAGE,
  pickImage,
  removeImageLabel,
  templateEditRequest,
  templateImageAlt,
  templateRequest,
  type ImagePick,
} from "@/lib/template-image-view";
import { useConnectionType } from "@/hooks/use-connection-type";
import { templateWarnings } from "@/lib/connection-type";
import { approvalBadge, renderPreview, syncVariables } from "@/lib/template-view";
import type { TemplateSummary } from "@/types/template";

interface NewTemplateDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The Modelo to edit; without one the dialog creates a new Modelo. */
  editing?: TemplateSummary | null;
  onSaved: (template: TemplateSummary) => void;
}

const labelClass = "block text-sm font-medium text-foreground";
const helpClass = "text-xs text-muted-foreground";

function FieldErrors({
  messages,
  id,
}: {
  messages: string[];
  id?: string;
}): React.ReactElement | null {
  if (messages.length === 0) return null;
  return (
    <ul id={id} className="space-y-1" role="alert">
      {messages.map((message) => (
        <li key={message} className="text-xs text-destructive-ink">
          {message}
        </li>
      ))}
    </ul>
  );
}

export function NewTemplateDialog({
  open,
  onOpenChange,
  editing = null,
  onSaved,
}: NewTemplateDialogProps): React.ReactElement {
  const [name, setName] = useState("");
  const [body, setBody] = useState("");
  const { view: connectionView } = useConnectionType();
  const [topic, setTopic] = useState<TemplateTopic>(DEFAULT_TEMPLATE_TOPIC);
  const [examples, setExamples] = useState<Record<string, string>>({});
  const [touched, setTouched] = useState<Set<string>>(new Set());
  const [serverViolations, setServerViolations] = useState<TemplateRuleViolation[]>([]);
  const [submitted, setSubmitted] = useState(false);
  const [saving, setSaving] = useState(false);
  const [fatal, setFatal] = useState<string | null>(null);
  const [savedMark, setSavedMark] = useState<string | null>(null);
  const [imagePick, setImagePick] = useState<ImagePick>(NO_IMAGE);
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const imageButtonRef = useRef<HTMLButtonElement>(null);
  const image = imageFromPick(imagePick);

  // Editing starts from the Modelo as saved, its own image kept until changed.
  useEffect(() => {
    if (!open || !editing) return;
    setName(editing.name);
    setBody(editing.body);
    setTopic(editing.topic);
    setExamples(Object.fromEntries(editing.variables.map((v) => [v.name, v.example])));
    setImagePick(currentImagePick(editing));
  }, [open, editing]);

  // The chosen file is previewed from an object URL, released when it changes or the dialog closes.
  useEffect(() => {
    if (!image) {
      setImageUrl(null);
      return;
    }
    const url = URL.createObjectURL(image);
    setImageUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [image]);

  const variables = useMemo(
    () =>
      syncVariables(
        body,
        Object.entries(examples).map(([n, example]) => ({ name: n, example }))
      ),
    [body, examples]
  );
  const violations = useMemo(
    () => validateTemplateDraft({ name, body, variables }),
    [name, body, variables]
  );

  function touch(key: string): void {
    setTouched((prev) => new Set(prev).add(key));
  }
  function isShown(key: string): boolean {
    return submitted || touched.has(key);
  }
  function clearServerViolations(): void {
    setServerViolations([]);
    setFatal(null);
  }
  function reset(): void {
    setName("");
    setBody("");
    setTopic(DEFAULT_TEMPLATE_TOPIC);
    setExamples({});
    setTouched(new Set());
    setServerViolations([]);
    setSubmitted(false);
    setFatal(null);
    setImagePick(NO_IMAGE);
  }
  function chooseImage(file: File | undefined): void {
    if (!file) return;
    clearServerViolations();
    setImagePick(pickImage(file));
  }
  function removeImage(): void {
    clearServerViolations();
    setImagePick(clearImagePick());
    // The remove button unmounts itself, so keyboard focus goes back to the picker.
    imageButtonRef.current?.focus();
  }
  function handleOpenChange(next: boolean): void {
    if (saving) return;
    if (!next) reset();
    onOpenChange(next);
  }

  function messagesFor(
    match: (v: TemplateRuleViolation) => boolean,
    key: string,
    extra: string[] = []
  ): string[] {
    const local = isShown(key) ? violations.filter(match).map((v) => v.message) : [];
    const remote = serverViolations.filter(match).map((v) => v.message);
    return Array.from(new Set([...local, ...extra, ...remote]));
  }
  const nameMessages = messagesFor((v) => v.field === "name", "name");
  const bodyMessages = messagesFor((v) => v.field === "body", "body");
  // Soft warnings about the Tipo de conexão: advice only, they never block saving.
  const bodyWarnings = templateWarnings(body, connectionView?.connectionType ?? null);
  const pickError = imagePickError(imagePick);
  const imageMessages = messagesFor((v) => v.field === "image", "image", pickError ? [pickError] : []);

  async function handleSubmit(event: React.FormEvent): Promise<void> {
    event.preventDefault();
    setSubmitted(true);
    setFatal(null);
    if (violations.length > 0 || imageBlocksSave(imagePick)) return;
    setSaving(true);
    try {
      const draft = { name, body, variables, topic };
      const { url, init } = editing
        ? templateEditRequest(editing.id, draft, imagePick)
        : { url: "/api/templates", init: templateRequest(draft, image) };
      const response = await fetch(url, init);
      const data = await response.json().catch(() => ({}));
      if ((response.status === 201 || response.status === 200) && data.template) {
        const template = data.template as TemplateSummary;
        const badge = approvalBadge(template.approvalStatus, template.approvalSimulated);
        toast.success(editing ? "Modelo salvo." : `Modelo criado. Situação: ${badge.label}.`);
        setSavedMark(editing ? "Modelo salvo" : "Modelo criado");
        onSaved(template);
        reset();
        onOpenChange(false);
        return;
      }
      if (response.status === 422 && Array.isArray(data.violations)) {
        setServerViolations(data.violations as TemplateRuleViolation[]);
        return;
      }
      // 409: an Envio with this Modelo is still sending; 404: it was excluded meanwhile.
      if ((response.status === 409 || response.status === 404) && typeof data.error === "string") {
        setFatal(data.error);
        return;
      }
      setFatal("Não foi possível salvar o modelo. Tente novamente.");
    } catch {
      setFatal("Não foi possível salvar o modelo. Verifique a conexão e tente novamente.");
    } finally {
      setSaving(false);
    }
  }

  const preview = renderPreview(body, variables);
  const previewImage = imageUrl ? { src: imageUrl, alt: templateImageAlt(name) } : imagePreview(imagePick);
  const blocked = (submitted && violations.length > 0) || imageBlocksSave(imagePick);
  if (typeof document === "undefined") return <></>;

  return (
    <>
    {savedMark && (
      <div className="pointer-events-none fixed inset-x-0 top-4 z-[60] flex justify-center">
        <div className="rounded-full border border-border bg-popover px-4 text-popover-foreground shadow-sm">
          <SuccessCheck label={savedMark} onDone={() => setSavedMark(null)} durationMs={2200} boxSize={20} boxRadius={7} fontSize={14} />
        </div>
      </div>
    )}
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="flex max-h-[calc(100dvh-2rem)] flex-col gap-0 overflow-hidden rounded-xl p-0 sm:max-w-2xl">
              <DialogHeader className="shrink-0 gap-1 px-5 pt-5 pr-14 sm:px-6 sm:pt-6 sm:pr-14">
                <DialogTitle className="text-base font-medium tracking-[-0.01em]">
                  {editing ? "Editar modelo de mensagem" : "Novo modelo de mensagem"}
                </DialogTitle>
                <DialogDescription className="text-[13px] leading-relaxed">
                  Escreva o aviso uma vez e use Campos para as partes que mudam de pessoa para pessoa.
                </DialogDescription>
              </DialogHeader>

              <form
                id="new-template-form"
                onSubmit={handleSubmit}
                noValidate
                className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4 sm:px-6 sm:py-5"
              >
                <div className="space-y-1.5">
                  <label htmlFor="template-name" className={labelClass}>
                    Nome do modelo
                  </label>
                  <input
                    id="template-name"
                    value={name}
                    placeholder="lembrete_horario"
                    autoComplete="off"
                    aria-invalid={nameMessages.length > 0}
                    className={cn(fieldClass, fieldBorder(nameMessages.length > 0))}
                    onChange={(e) => {
                      setName(e.target.value);
                      clearServerViolations();
                    }}
                    onBlur={() => touch("name")}
                  />
                  <p className={helpClass}>
                    Use só letras minúsculas, números e sublinhado (_). Exemplo: lembrete_horario.
                  </p>
                  <FieldErrors messages={nameMessages} />
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="template-topic" className={labelClass}>
                    Assunto
                  </label>
                  <select
                    id="template-topic"
                    value={topic}
                    className={cn(fieldClass, fieldBorder(false))}
                    onChange={(e) => {
                      if (isTemplateTopic(e.target.value)) setTopic(e.target.value);
                    }}
                  >
                    {TEMPLATE_TOPICS.map((option) => (
                      <option key={option.id} value={option.id}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                  <p className={helpClass}>Ajuda a encontrar o modelo depois, junto dos outros do mesmo assunto.</p>
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="template-body" className={labelClass}>
                    Texto da mensagem
                  </label>
                  <textarea
                    id="template-body"
                    rows={5}
                    value={body}
                    placeholder="Olá, {{nome}}! Sua aula de {{materia}} será em {{data}}."
                    aria-invalid={bodyMessages.length > 0}
                    className={cn(
                      fieldClass,
                      "h-auto py-2 leading-relaxed",
                      fieldBorder(bodyMessages.length > 0)
                    )}
                    onChange={(e) => {
                      setBody(e.target.value);
                      clearServerViolations();
                    }}
                    onBlur={() => touch("body")}
                  />
                  <p className={helpClass}>
                    Para uma parte que muda, escreva o nome do Campo entre duas chaves, como{" "}
                    {"{{nome}}"}. Use só letras minúsculas, números e sublinhado (_). O texto não
                    pode começar nem terminar com um Campo.{" "}
                    <span className="tabular-nums">
                      ({body.length}/{TEMPLATE_BODY_MAX_LENGTH} caracteres)
                    </span>
                  </p>
                  <FieldErrors messages={bodyMessages} />
                  <div aria-live="polite" className="space-y-1.5">
                    {bodyWarnings.map((warning) => (
                      <Banner key={warning.code} tone="warning">{warning.message}</Banner>
                    ))}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <span id="template-image-label" className={labelClass}>
                    Imagem (opcional)
                  </span>
                  <input
                    ref={imageInputRef}
                    type="file"
                    hidden
                    accept={IMAGE_INPUT_ACCEPT}
                    aria-labelledby="template-image-label"
                    onChange={(e) => {
                      chooseImage(e.target.files?.[0]);
                      // So choosing the same file again still fires a change.
                      e.target.value = "";
                    }}
                  />
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      ref={imageButtonRef}
                      type="button"
                      aria-describedby={
                        imageMessages.length > 0
                          ? "template-image-help template-image-errors"
                          : "template-image-help"
                      }
                      onClick={() => imageInputRef.current?.click()}
                      className={cn(secondaryButton, focusRing)}
                    >
                      <ImagePlus aria-hidden="true" className="h-4 w-4" />
                      {chooseImageLabel(imagePick)}
                    </button>
                    {image && (
                      <span className="min-w-0 max-w-48 truncate text-xs text-muted-foreground">
                        {image.name}
                      </span>
                    )}
                    {imagePick.kind !== "none" && (
                      <button
                        type="button"
                        onClick={removeImage}
                        className={cn(secondaryButton, focusRing)}
                      >
                        {removeImageLabel(imagePick)}
                      </button>
                    )}
                  </div>
                  <p id="template-image-help" className={helpClass}>
                    JPEG ou PNG, com até 5 MB. Ela aparece acima do texto na mensagem.
                  </p>
                  <FieldErrors id="template-image-errors" messages={imageMessages} />
                </div>

                <div className="space-y-1.5">
                  <span className={labelClass}>Campos</span>
                  {variables.length === 0 ? (
                    <p className={helpClass}>
                      Nenhum Campo ainda. Os Campos que você escrever no texto aparecem aqui.
                    </p>
                  ) : (
                    <div className="space-y-3">
                      <p className={helpClass}>
                        Informe um exemplo real para cada Campo, como apareceria na mensagem.
                      </p>
                      {variables.map((variable) => {
                        const key = `example:${variable.name}`;
                        const messages = messagesFor(
                          (v) => v.field === "variables" && v.variable === variable.name,
                          key
                        );
                        return (
                          <div key={variable.name} className="space-y-1">
                            <div className="flex items-center gap-3">
                              <code className="w-32 shrink-0 truncate rounded-sm bg-emerald-100 px-2 py-1.5 text-sm text-emerald-800">
                                {variable.name}
                              </code>
                              <input
                                aria-label={`Exemplo para o Campo ${variable.name}`}
                                value={variable.example}
                                placeholder="Exemplo"
                                aria-invalid={messages.length > 0}
                                className={cn(fieldClass, fieldBorder(messages.length > 0))}
                                onChange={(e) => {
                                  setExamples((prev) => ({
                                    ...prev,
                                    [variable.name]: e.target.value,
                                  }));
                                  clearServerViolations();
                                }}
                                onBlur={() => touch(key)}
                              />
                            </div>
                            <FieldErrors messages={messages} />
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {(body.trim() || previewImage) && (
                  <div className="space-y-1.5">
                    <span className={labelClass}>Prévia</span>
                    <MessageBubble image={previewImage}>
                      {body.trim() && <div className="whitespace-pre-wrap">{preview}</div>}
                    </MessageBubble>
                  </div>
                )}

                {(fatal || blocked) && (
                  <p className="text-sm text-destructive-ink" role="alert">
                    {fatal ?? "Corrija os avisos em vermelho acima para salvar o modelo."}
                  </p>
                )}
              </form>

              <DialogFooter className="shrink-0 gap-2 bg-muted/50 px-5 py-4 sm:px-6">
                <button
                  type="button"
                  onClick={() => handleOpenChange(false)}
                  disabled={saving}
                  className={cn(secondaryButton, focusRing, "w-full sm:w-auto")}
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  form="new-template-form"
                  disabled={saving || blocked}
                  className={cn(primaryButton, focusRing, "w-full sm:w-auto")}
                >
                  {saving && <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden />}
                  Salvar modelo
                </button>
              </DialogFooter>
      </DialogContent>
    </Dialog>
    </>
  );
}
