import type { Metadata, Viewport } from "next";
import "./globals.css";
import { DynamicBackground } from "@/components/DynamicBackground";

export const metadata: Metadata = {
  metadataBase: new URL("https://crestpos.business"),
  title: "TradePOS by CREST — Modern POS & Business Management System in Tanzania",
  description:
    "TradePOS (Crest POS) is an enterprise Point of Sale, inventory, multi-branch store, customer accounts, expenses, and delivery management system built by CREST GROUP for businesses in Tanzania & East Africa.",
  keywords: [
    "TradePOS",
    "Crest POS",
    "crestpos.business",
    "POS system Tanzania",
    "Point of Sale software Dar es Salaam",
    "inventory management Tanzania",
    "multi-branch POS East Africa",
    "business management software Tanzania",
    "CREST GROUP",
  ],
  alternates: {
    canonical: "/",
  },
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      "max-image-preview": "large",
      "max-snippet": -1,
      "max-video-preview": -1,
    },
  },
  openGraph: {
    type: "website",
    url: "https://crestpos.business/",
    siteName: "TradePOS by CREST",
    title: "TradePOS — Modern POS & Business Management System",
    description:
      "Enterprise POS, inventory control, multi-branch store operations, customer accounts, expenses, and deliveries — powered by CREST GROUP.",
    images: [{ url: "/icons/icon-512.png", width: 512, height: 512, alt: "TradePOS by CREST" }],
  },
  twitter: {
    card: "summary",
    title: "TradePOS — Modern POS & Business Management System",
    description:
      "Enterprise Point of Sale, inventory, multi-branch, and store management built by CREST GROUP.",
    images: ["/icons/icon-512.png"],
  },
  manifest: "/manifest.json",
  icons: {
    icon: [
      { url: "/favicon.ico", sizes: "any" },
      { url: "/favicon-48x48.png", sizes: "48x48", type: "image/png" },
      { url: "/favicon-32x32.png", sizes: "32x32", type: "image/png" },
      { url: "/favicon-16x16.png", sizes: "16x16", type: "image/png" },
      { url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
    ],
    apple: "/icons/icon-192.png",
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "TradePOS",
  },
};

export const viewport: Viewport = {
  themeColor: "#E1FFAC",
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="sw">
      <head>
        <meta name="apple-mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
        <meta name="apple-mobile-web-app-title" content="TradePOS" />
        <link rel="apple-touch-icon" href="/icons/icon-192.png" />
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{
            __html: JSON.stringify({
              "@context": "https://schema.org",
              "@graph": [
                {
                  "@type": "SoftwareApplication",
                  "@id": "https://crestpos.business/#app",
                  name: "TradePOS by CREST",
                  applicationCategory: "BusinessApplication",
                  operatingSystem: "Web, Android, iOS",
                  url: "https://crestpos.business/",
                  image: "https://crestpos.business/icons/icon-512.png",
                  description:
                    "Enterprise Point of Sale (POS), inventory, customer accounts, expenses, multi-branch, and delivery management system for businesses in Tanzania and East Africa.",
                  publisher: {
                    "@type": "Organization",
                    name: "CREST GROUP",
                    url: "https://crestcompanygroup.com/",
                  },
                },
                {
                  "@type": "WebSite",
                  "@id": "https://crestpos.business/#website",
                  url: "https://crestpos.business/",
                  name: "TradePOS by CREST",
                },
              ],
            }),
          }}
        />
        <script
          dangerouslySetInnerHTML={{
            __html: `
              if (typeof window !== 'undefined') {
                window.__deferredPwaPrompt = null;
                window.addEventListener('beforeinstallprompt', function(e) {
                  e.preventDefault();
                  window.__deferredPwaPrompt = e;
                  window.dispatchEvent(new Event('tradepos-pwa-prompt-ready'));
                });
                window.addEventListener('appinstalled', function() {
                  window.__deferredPwaPrompt = null;
                  window.dispatchEvent(new Event('tradepos-pwa-installed'));
                });
              }
            `,
          }}
        />
      </head>
      <body className="antialiased text-[#1E241E] min-h-screen relative font-sans">
        {/* Dynamic Multi-Photo Business Background cycling smoothly across the entire system */}
        <DynamicBackground />
        
        {/* Main Content */}
        <div className="relative z-10 min-h-screen">
          {children}
        </div>

        {/* PWA Service Worker Registration */}
        <script
          dangerouslySetInnerHTML={{
            __html: `
              if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
                if (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1') {
                  navigator.serviceWorker.getRegistrations().then(function(registrations) {
                    for (var r of registrations) {
                      r.unregister();
                    }
                  });
                } else {
                  navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(function(err) {
                    console.warn('TradePOS PWA ServiceWorker registration failed:', err);
                  });
                }
              }
            `,
          }}
        />
      </body>
    </html>
  );
}
