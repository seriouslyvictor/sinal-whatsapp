import Image from "next/image";

import { BASE_PATH } from "@/lib/demo/config";

export function SinalIcon({ size = 32, className }: { size?: number; className?: string }): React.ReactElement {
  return <Image src={`${BASE_PATH}/brand/icon-256.png`} width={size} height={size} alt="" className={className} />;
}
