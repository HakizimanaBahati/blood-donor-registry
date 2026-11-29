import type { Metadata } from "next";
import type { ReactNode } from "react";

import { AuthProvider } from "@/components/AuthProvider";
import { I18nProvider } from "@/components/I18nProvider";
import { getDictionary } from "@/lib/i18n";
import { DEFAULT_LOCALE } from "@/lib/i18n/locales";

import "./globals.css";

// Metadata is rendered on the server, where the locale is always English.
// I18nProvider replaces the title and description after hydration.
const english = getDictionary(DEFAULT_LOCALE);

export const metadata: Metadata = {
  title: english.common.appName,
  description: english.common.metadataDescription,
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body className="antialiased">
        <I18nProvider>
          <AuthProvider>{children}</AuthProvider>
        </I18nProvider>
      </body>
    </html>
  );
}
