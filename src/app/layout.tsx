import { Suspense } from "react";
import type { Metadata } from "next";
import { Albert_Sans, Barlow_Condensed, JetBrains_Mono } from "next/font/google";
import { connection } from "next/server";
import { I18nProvider } from "@/components/I18nProvider";
import { getServerLocale } from "@/lib/i18n-server";
import "./globals.css";

const barlowCondensed = Barlow_Condensed({
  variable: "--font-barlow-condensed",
  weight: ["700", "800"],
  subsets: ["latin"],
});

const albertSans = Albert_Sans({
  variable: "--font-albert-sans",
  weight: ["400", "500", "600", "700"],
  subsets: ["latin"],
});

const jetbrainsMono = JetBrains_Mono({
  variable: "--font-jetbrains-mono",
  weight: ["500", "600"],
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "OpenBracket | Competitive Game Tournament Arena",
  description:
    "Open-source tournament arena with config-matched Excel and CSV roster import, interactive SVG DAG brackets, and live score overrides.",
};

async function LocaleBoundary({ children }: { children: React.ReactNode }) {
  await connection();
  const locale = await getServerLocale();
  return (
    <I18nProvider key={locale} initialLocale={locale}>
      {children}
    </I18nProvider>
  );
}

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${barlowCondensed.variable} ${albertSans.variable} ${jetbrainsMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col bg-arena-ground text-arena-ink">
        <Suspense fallback={<div className="min-h-full bg-arena-ground" />}>
          <LocaleBoundary>{children}</LocaleBoundary>
        </Suspense>
      </body>
    </html>
  );
}
