import type { Metadata } from "next";
import LegalDocument from "@/components/LegalDocument";
import { EULA_HTML } from "@/content/legal/generated";
import { SITE_URL } from "@/lib/siteUrl";

export const metadata: Metadata = {
  title: "End User License Agreement | Explore the Universe 2175",
  description:
    "The license terms for playing Explore the Universe 2175 on Steam, including demo, playtest, and Early Access builds.",
  alternates: { canonical: "./" },
  openGraph: {
    title: "End User License Agreement | Explore the Universe 2175",
    description: "The license terms for playing Explore the Universe 2175.",
    url: `${SITE_URL}/eula`,
    siteName: "Explore the Universe 2175",
    type: "website",
  },
};

export default function EulaPage() {
  return (
    <LegalDocument
      icon="📜"
      title="End User License Agreement"
      intro="The terms for playing Explore the Universe 2175, including the demo, playtests, and Early Access."
      effectiveDate="December 6, 2026"
      html={EULA_HTML}
    />
  );
}
