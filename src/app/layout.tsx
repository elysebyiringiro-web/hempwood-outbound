import type { Metadata } from "next";
import { DM_Sans } from "next/font/google";
import { ClerkProvider } from "@clerk/nextjs";
import "./globals.css";

const dmSans = DM_Sans({
  variable: "--font-dm-sans",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "HempWood Outbound CRM",
  description: "Project-informed outbound campaign workspace for HempWood",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`${dmSans.variable} h-full antialiased`}
    >
      <body><ClerkProvider appearance={{ variables: {
        fontFamily: "var(--font-dm-sans), sans-serif", fontSize: "14px",
      } }}>{children}</ClerkProvider></body>
    </html>
  );
}
