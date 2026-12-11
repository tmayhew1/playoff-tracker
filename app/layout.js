import { Public_Sans, Playfair_Display, Source_Serif_4 } from "next/font/google";
import "./globals.css";
import { BuildWatch } from "./components/build-watch";

// Self-hosted through next/font rather than an @import in globals.css: an
// @import is only legal before any other rule, and Tailwind's `@tailwind base`
// expands ahead of it, so the imported sheet landed ~24kB into the bundle and
// every browser dropped it on the floor. The faces never loaded anywhere, and
// each platform silently substituted its own UI font — which is why the type
// looked one size on a laptop and another on a phone. next/font also emits a
// metric-adjusted fallback face (size-adjust/ascent-override), so the text
// occupies the same box before and after the real font arrives.
// Three faces, each with one job, like a newspaper sports page:
//   Public Sans      tables, numbers, buttons, labels (the app's default).
//                    A Libre Franklin descendant that, unlike Libre Franklin
//                    on Google Fonts, has tabular figures, so stat columns line up.
//   Source Serif 4   headlines, explanations and italic notes
//   Playfair Display the masthead only
// Pick a face with Tailwind's font-sans / font-serif / font-display, or the
// .headline / .subhead classes in globals.css. Don't name a font anywhere
// else, so the app stays on these three.
const publicSans = Public_Sans({
  subsets: ["latin"],
  variable: "--font-sans",
  display: "swap",
});

const sourceSerif = Source_Serif_4({
  subsets: ["latin"],
  variable: "--font-serif",
  display: "swap",
});

const playfair = Playfair_Display({
  subsets: ["latin"],
  style: ["normal", "italic"],
  variable: "--font-playfair",
  display: "swap",
});

export const metadata = {
  title: "NBA Box Score Value Added Tracker",
  description: "Value Added across every NBA season",
};

// No maximumScale/userScalable lock: pinch-zoom stays available on phones,
// where the dense stat tables most need it. iOS Safari's auto-zoom on focusing
// a sub-16px input is handled in globals.css instead, by giving text inputs
// 16px on touch screens.
export const viewport = {
  width: "device-width",
  initialScale: 1,
  // The page background, so the browser's own chrome (Android's address bar,
  // Safari's status bar) matches instead of framing the page in white.
  themeColor: "#f5f5f4",
};

export default function RootLayout({ children }) {
  return (
    <html lang="en" className={`${publicSans.variable} ${sourceSerif.variable} ${playfair.variable}`}>
      <body>
        {/* Renders nothing; reloads the page when a stale phone tab is still
            running a previous deployment. */}
        <BuildWatch />
        {children}
      </body>
    </html>
  );
}
