"use client";

import { useState } from "react";
import Cropper, { type Area, type Point } from "react-easy-crop";
import { HugeiconsIcon } from "@hugeicons/react";
import { Loading03Icon, MinusSignIcon, PlusSignIcon } from "@hugeicons/core-free-icons";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Slider } from "@/components/ui/slider";
import type { CropArea } from "@/lib/profile-picture-crop";

const MIN_ZOOM = 1;
const MAX_ZOOM = 4;
const ZOOM_STEP = 0.1;

/**
 * Positions and zooms the chosen photo inside WhatsApp's round frame. Drag,
 * pinch, scroll or use the arrow keys on the photo; the slider zooms.
 * `onConfirm` gets the chosen square in the photo's own pixels.
 */
export function PhotoCropDialog({ image, onConfirm, onCancel }: {
  /** Object URL of the original photo; the dialog is open while it is set. */
  image: string | null;
  onConfirm: (area: CropArea) => Promise<void>;
  onCancel: () => void;
}) {
  const [crop, setCrop] = useState<Point>({ x: 0, y: 0 });
  const [zoom, setZoom] = useState(MIN_ZOOM);
  const [area, setArea] = useState<Area | null>(null);
  const [busy, setBusy] = useState(false);

  // A new photo starts centered and unzoomed; adjusting the same one again keeps its framing.
  const [framed, setFramed] = useState<string | null>(null);
  if (image && image !== framed) {
    setFramed(image);
    setCrop({ x: 0, y: 0 });
    setZoom(MIN_ZOOM);
    setArea(null);
  }

  const nudge = (delta: number) => setZoom(value => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round((value + delta) * 10) / 10)));

  async function confirm() {
    if (!area) return;
    setBusy(true);
    try { await onConfirm(area); } finally { setBusy(false); }
  }

  return (
    <Dialog open={image !== null} onOpenChange={open => { if (!open && !busy) onCancel(); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Ajustar foto</DialogTitle>
          <DialogDescription>Arraste para posicionar e use o controle para aproximar. O círculo mostra o que aparece no WhatsApp.</DialogDescription>
        </DialogHeader>
        <div className="relative aspect-square w-full overflow-hidden rounded-lg bg-muted">
          {image && <Cropper
            image={image}
            crop={crop}
            zoom={zoom}
            minZoom={MIN_ZOOM}
            maxZoom={MAX_ZOOM}
            aspect={1}
            cropShape="round"
            showGrid={false}
            objectFit="cover"
            onCropChange={setCrop}
            onZoomChange={setZoom}
            // Not onCropComplete: it fires on mouse-up, which can land before the
            // last drag frame is applied, leaving the area a step behind.
            onCropAreaChange={(_, pixels) => setArea(pixels)}
            mediaProps={{ alt: "Foto escolhida" }}
            cropperProps={{ "aria-label": "Área da foto. Use as setas para mover." }}
          />}
        </div>
        <div className="flex items-center gap-3">
          <Button variant="ghost" size="icon" onClick={() => nudge(-0.5)} disabled={busy || zoom <= MIN_ZOOM} aria-label="Afastar"><HugeiconsIcon icon={MinusSignIcon} /></Button>
          <Slider value={[zoom]} min={MIN_ZOOM} max={MAX_ZOOM} step={ZOOM_STEP} onValueChange={([value]) => setZoom(value)} disabled={busy} aria-label="Aproximação" className="flex-1" />
          <Button variant="ghost" size="icon" onClick={() => nudge(0.5)} disabled={busy || zoom >= MAX_ZOOM} aria-label="Aproximar"><HugeiconsIcon icon={PlusSignIcon} /></Button>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onCancel} disabled={busy}>Cancelar</Button>
          <Button onClick={() => void confirm()} disabled={busy || !area}>
            {busy && <HugeiconsIcon icon={Loading03Icon} data-icon="inline-start" className="animate-spin motion-reduce:animate-none" />}
            Usar foto
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
