import { Geist, Geist_Mono, Montserrat } from "next/font/google";
import { ClientLayout } from "@/components/client-layout";
import "./globals.css";
import { cn } from "cn";
import type { Metadata } from "next";

export const metadata: Metadata = {
  metadataBase: new URL(process.env.AUTH_URL ?? "http://localhost:3000"),
  title: { default: "Sinal", template: "%s | Sinal" },
  description: "Avisos por WhatsApp a partir de uma planilha: prepare, confira e acompanhe a entrega.",
  openGraph: {
    title: "Sinal",
    description: "Avisos por WhatsApp a partir de uma planilha.",
    siteName: "Sinal",
    locale: "pt_BR",
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: "Sinal",
    description: "Avisos por WhatsApp a partir de uma planilha.",
  },
};

const montserrat = Montserrat({subsets:['latin'],variable:'--font-sans'});

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>): React.ReactElement {
  return (
    <html lang="pt-br" suppressHydrationWarning className={cn("font-sans", montserrat.variable)}>
      <body
        className={`${geistSans.variable} ${geistMono.variable} antialiased`}
      >
        <ClientLayout>{children}</ClientLayout>
      </body>
    </html>
  );
}
