import { EnvioTracking } from "@/components/envio/tracking";

export default async function EnvioPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ motivo?: string | string[] }>;
}): Promise<React.ReactElement> {
  const { id } = await params;
  const { motivo } = await searchParams;
  // Set by the Confira step when the server refused to start the Envio.
  return <EnvioTracking campaignId={id} startRefusal={typeof motivo === "string" ? motivo : null} />;
}
