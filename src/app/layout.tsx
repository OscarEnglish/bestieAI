import type { Metadata, Viewport } from "next";
import "./globals.css";
import { UpdatePrompt } from "@/components/UpdatePrompt";

export const metadata: Metadata = {
  title: "Bestie AI - Emotionally Adaptive AI Companion",
  description: "An emotionally adaptive companion with dynamic boundaries and emotional memory.",
  manifest: "/manifest.json",
  icons: {
    icon: [
      { url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
    apple: [{ url: "/icons/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
  },
  appleWebApp: {
    capable: true,
    title: "Bestie AI",
    statusBarStyle: "black-translucent",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-slate-950 text-slate-100 antialiased">
        {children}
        <UpdatePrompt />
      </body>
    </html>
  );
}
