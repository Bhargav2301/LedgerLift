import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import UniversalSidebarToggle from "./universal-sidebar-toggle";
import ProductTour from "./product-tour";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "LedgerLift — Bank Statement PDF to Excel",
  description: "Invite-only bank statement extraction, review, and formula-linked Excel exports for CA firms.",
  other: {
    "codex-preview": "development",
  },
  icons: {
    icon: "/favicon.svg",
    shortcut: "/favicon.svg",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body
        className={`${geistSans.variable} ${geistMono.variable} antialiased`}
      >
        <UniversalSidebarToggle />
        {children}
        <ProductTour />
      </body>
    </html>
  );
}
