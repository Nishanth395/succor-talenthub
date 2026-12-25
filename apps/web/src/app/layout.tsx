import type { Metadata } from "next";
import { AuthProvider } from "@/components/shared/auth-provider";
import "@/styles/globals.css";

export const metadata: Metadata = {
  title: "Succor TalentHub",
  description: "Recruitment and workforce management platform for Succor Technology Services.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="bg-background text-foreground min-h-screen">
        <AuthProvider>{children}</AuthProvider>
      </body>
    </html>
  );
}
