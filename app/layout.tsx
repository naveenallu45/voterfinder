import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Voter Finder",
  description: "Search voters by name, ID, house number, or face photo",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
