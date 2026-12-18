import type { Metadata } from "next";
import LegalDocument from "@/components/LegalDocument";
import { PRIVACY_HTML } from "@/content/legal/generated";
import { SITE_URL } from "@/lib/siteUrl";

export const metadata: Metadata = {
  title: "Privacy Policy | Explore the Universe 2175",
  description:
    "What data Explore the Universe 2175 and exploretheuniverse2175.com collect, how it is used, how long it is kept, and your rights.",
  alternates: { canonical: "./" },
  openGraph: {
    title: "Privacy Policy | Explore the Universe 2175",
    description:
      "What data Explore the Universe 2175 collects, how it is used, and your rights.",
    url: `${SITE_URL}/privacy`,
    siteName: "Explore the Universe 2175",
    type: "website",
  },
};

export default function PrivacyPolicyPage() {
  return (
    <LegalDocument
      icon="🔒"
      title="Privacy Policy"
      intro="What we collect through the game and this website, why, how long we keep it, and how to ask us to show or delete it."
      effectiveDate="December 6, 2026"
      html={PRIVACY_HTML}
    />
  );
}
