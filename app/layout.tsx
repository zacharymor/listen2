import type { Metadata, Viewport } from "next";
import { Bricolage_Grotesque } from "next/font/google";
import type { ReactNode } from "react";
import "./globals.css";

const font = Bricolage_Grotesque({ subsets: ["latin"], axes: ["wdth"] });

export const metadata: Metadata = {
  title: "listen2",
  description: "Sign up with Google and connect your Spotify account.",
};

export const viewport: Viewport = { themeColor: "#ffc22e" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={font.className}>
      <body>{children}</body>
    </html>
  );
}
