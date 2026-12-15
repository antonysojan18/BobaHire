import type { Metadata } from "next";
import "./globals.css";

const appBaseUrl = (
  process.env.NEXT_PUBLIC_APP_URL || "https://careers.bobalive.in"
).replace(/\/+$/, "");

export const metadata: Metadata = {
  metadataBase: new URL(appBaseUrl),
  title: "BobaLive Careers",
  description: "Screen leads, dispatch CV upload requests, and monitor automated AI candidate scoring.",
  openGraph: {
    title: "BobaLive Careers",
    description: "Screen leads, dispatch CV upload requests, and monitor automated AI candidate scoring.",
    url: appBaseUrl,
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="h-full antialiased">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          href="https://fonts.googleapis.com/css2?family=Outfit:wght@700;800;900&display=swap"
          rel="stylesheet"
        />
      </head>
      <body className="min-h-full flex flex-col bg-background text-foreground">
        {children}
      </body>
    </html>
  );
}
