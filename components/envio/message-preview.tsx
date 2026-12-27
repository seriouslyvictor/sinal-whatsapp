import { ExpandableText } from "@/components/expandable-text";
import { MessageBubble } from "@/components/envio/message-bubble";
import type { ImageSource } from "@/lib/template-image-view";
import type { OptOutPreview } from "@/lib/opt-out";

/** One Recipient's message as it will arrive: image, text and the provider's opt-out. */
export function MessagePreview({
  image,
  text,
  optOut,
}: {
  image: ImageSource | null;
  text: string;
  optOut: OptOutPreview | null;
}): React.ReactElement {
  return (
    <>
      <MessageBubble image={image}>
        <ExpandableText className="whitespace-pre-wrap text-[13px] leading-relaxed">
          {text}
          {optOut?.kind === "line" && `

${optOut.text}`}
        </ExpandableText>
      </MessageBubble>
      {optOut?.kind === "button" && (
        <>
          <p className="mt-2 text-xs text-muted-foreground">{optOut.footer}</p>
          <p className="mt-2 rounded-lg border border-border py-1.5 text-center text-[13px] font-medium text-primary">
            {optOut.label}
          </p>
        </>
      )}
    </>
  );
}
