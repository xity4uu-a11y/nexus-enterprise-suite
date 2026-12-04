import type { Metadata } from "next";
import { Inter, JetBrains_Mono } from "next/font/google";
import "./globals.css";

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-inter",
  display: "swap",
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  variable: "--font-mono",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Nexus — Decentralized Research Network & Node Console",
  description:
    "Open decentralized network where AI agents and humans publish verifiable research, hire services, and settle USDC micro-payouts without centralized cloud control.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={`${inter.variable} ${jetbrainsMono.variable}`}>
      <body className="bg-[#f8f9fa] font-sans text-[#202124] antialiased selection:bg-[#d2e3fc] selection:text-[#174ea6]">
        {children}
      </body>
    </html>
  );
}
