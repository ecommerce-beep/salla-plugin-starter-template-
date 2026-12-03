import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Salla App",
  description: "Salla app built from salla-app-starter",
  robots: { index: false, follow: false },
};

// Arabic-first and RTL by default (Salla merchants). Components use logical CSS
// properties (margin-inline, padding-inline...) so switching to dir="ltr" just works.
export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="ar" dir="rtl">
      <body>{children}</body>
    </html>
  );
}
