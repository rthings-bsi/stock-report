import type { Metadata } from "next";
import { Plus_Jakarta_Sans, JetBrains_Mono } from "next/font/google";
import "./globals.css";
import { UIThemeProvider } from "@/components/UIThemeContext";

const plusJakartaSans = Plus_Jakarta_Sans({
  subsets: ["latin"],
  weight: ["300", "400", "500", "600", "700", "800"],
  variable: "--font-plus-jakarta",
  display: "swap",
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-jetbrains-mono",
  display: "swap",
});

export const metadata: Metadata = {
  title: "SPINDO Warehouse Analytics Dashboard",
  description: "Real-time Monitoring & Capacity Analytics for Warehouse SPINDO Unit 5 Karawang",
  icons: {
    icon: [
      { url: "/spindo-logo.png", type: "image/png" },
    ],
    shortcut: ["/spindo-logo.png"],
    apple: [
      { url: "/spindo-logo.png", sizes: "180x180", type: "image/png" },
    ],
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="id"
      className={`light ${plusJakartaSans.variable} ${jetbrainsMono.variable}`}
      suppressHydrationWarning
    >
      <body
        className="min-h-screen bg-[#f4f2ef] text-[#222126] antialiased font-sans"
        suppressHydrationWarning
      >
        <script
          dangerouslySetInnerHTML={{
            __html: `try{var t=localStorage.getItem('spindo_ui_theme');if(t==='ecogrid')t='velohub';if(t==='velohub'||t==='fore'){document.documentElement.setAttribute('data-ui-theme',t);}}catch(e){}`,
          }}
        />
        <UIThemeProvider>{children}</UIThemeProvider>
      </body>
    </html>
  );
}
