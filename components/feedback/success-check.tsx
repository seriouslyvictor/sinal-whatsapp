"use client";

// Self-dismissing success tick: mounts unchecked, springs to checked on the next frame, then calls onDone after durationMs.
// Key it by label so a new celebration restarts it.

import { useEffect, useRef, useState } from "react";
import SpringCheck from "@/components/react-bits/spring-check";

interface SuccessCheckProps {
  label: string;
  onDone: () => void;
  durationMs?: number;
  boxSize?: number;
  boxRadius?: number;
  fontSize?: number;
}

export function SuccessCheck({ label, onDone, durationMs = 2400, boxSize, boxRadius, fontSize }: SuccessCheckProps): React.ReactElement {
  const [checked, setChecked] = useState(false);
  const onDoneRef = useRef(onDone);
  useEffect(() => { onDoneRef.current = onDone; });
  useEffect(() => {
    const frame = requestAnimationFrame(() => setChecked(true));
    const timer = setTimeout(() => onDoneRef.current(), durationMs);
    return () => { cancelAnimationFrame(frame); clearTimeout(timer); };
  }, [durationMs]);
  return (
    <span className="pointer-events-none" role="status">
      <SpringCheck checked={checked} onChange={() => {}} label={label} boxSize={boxSize} boxRadius={boxRadius} fontSize={fontSize} strike="none" />
    </span>
  );
}
