import type { Metadata, Viewport } from "next";
import { Inter, Playfair_Display, Lora } from "next/font/google";
import Link from "next/link";
import "./globals.css";

const display = Playfair_Display({ subsets: ["latin"], variable: "--font-display", display: "swap" });
const script = Lora({ subsets: ["latin"], variable: "--font-script", display: "swap", style: ["normal", "italic"] });
const inter = Inter({ subsets: ["latin"], variable: "--font-body", display: "swap" });

export const metadata: Metadata = {
  title: "Neville — prototype",
  description:
    "Type what you want, hear your manifestation.",
  robots: { index: false, follow: false },
  appleWebApp: { title: "Neville", statusBarStyle: "black-translucent" },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: [
    { media: "(prefers-color-scheme: dark)", color: "#0A0A0F" },
    { media: "(prefers-color-scheme: light)", color: "#F2EDE3" },
  ],
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${display.variable} ${script.variable} ${inter.variable}`}>
      <body>
        <header className="top">
          <Link href="/" className="brand" aria-label="Neville, home">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/icon.svg" alt="" width={30} height={30} />
            <span>neville</span>
          </Link>
          <nav>
            <Link href="/">Create</Link>
            <Link href="/library">Library</Link>
            <Link href="/playlists">Playlists</Link>
            <Link href="/voices">Voices</Link>
            <Link href="/settings">Settings</Link>
            <Link href="/account">Account</Link>
          </nav>
        </header>
        <main>{children}</main>
        <footer className="foot">
          Prototype. Your wish is sent to an AI service to write and record your affirmation.
          What you save stays on this device unless you sign in. Free recordings are limited each day.
        </footer>
      </body>
    </html>
  );
}
