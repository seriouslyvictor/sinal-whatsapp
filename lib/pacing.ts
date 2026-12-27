/**
 * Pacing of an Envio: the gap between sends and what it means for how long an
 * Envio takes. Client-safe (no server imports): Confira uses it in the browser.
 */

/**
 * The gap between two sends from the same Número de envio: each one is drawn
 * at random from this range (whole seconds), so sends don't land on a fixed beat.
 */
export type Pacing = {
  readonly minGapSeconds: number;
  readonly maxGapSeconds: number;
};

/** A whole number of seconds drawn uniformly from the Pacing range, both ends included. */
export function pickGapSeconds(pacing: Pacing, random: () => number = Math.random): number {
  const min = Math.ceil(pacing.minGapSeconds);
  const max = Math.max(min, Math.floor(pacing.maxGapSeconds));
  return min + Math.floor(random() * (max - min + 1));
}

/** Whole minutes an Envio of `recipientCount` sends takes at the Pacing's average gap; null when there is nothing to send. */
export function estimateEnvioMinutes(pacing: Pacing, recipientCount: number): number | null {
  if (recipientCount <= 0) return null;
  const averageGap = (pacing.minGapSeconds + pacing.maxGapSeconds) / 2;
  return Math.max(1, Math.ceil((recipientCount * averageGap) / 60));
}

/** "Este Envio leva cerca de 50 minutos" / "1 h 20 min", for Confira; null when there is nothing to send. */
export function describeEnvioDuration(pacing: Pacing, recipientCount: number): string | null {
  const minutes = estimateEnvioMinutes(pacing, recipientCount);
  if (minutes === null) return null;
  let duration: string;
  if (minutes < 60) {
    duration = minutes === 1 ? "1 minuto" : `${minutes} minutos`;
  } else {
    const rest = minutes % 60;
    duration = rest === 0 ? `${Math.floor(minutes / 60)} h` : `${Math.floor(minutes / 60)} h ${rest} min`;
  }
  return `Este Envio leva cerca de ${duration}`;
}
