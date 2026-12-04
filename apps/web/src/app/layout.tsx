import type { Metadata } from "next";
import { Fraunces, Outfit } from "next/font/google";
import { Header } from "@/components/Header";
import { AuthProvider } from "@/lib/auth";
import "./globals.css";

const sans = Outfit({ subsets: ["latin"], variable: "--font-sans" });
const display = Fraunces({ subsets: ["latin"], variable: "--font-display" });

export const metadata: Metadata = {
  title: "Kluby",
  description: "Reservas de mesas para boliches. El cliente entra con QR y el dueño ordena cada fecha.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="es">
      <body className={`${sans.variable} ${display.variable}`}>
        <AuthProvider>
          <Header />
          <main className="page">{children}</main>
        </AuthProvider>
      </body>
    </html>
  );
}
