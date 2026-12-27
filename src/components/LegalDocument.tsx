import Link from "next/link";
import Header from "@/components/Header";
import Footer from "@/components/Footer";

type Props = {
  icon: string;
  title: string;
  intro: string;
  effectiveDate: string;
  html: string;
};

// Renders a legal document generated from src/content/legal/*.md
// (see scripts/build-legal.py). The HTML is our own static content.
export default function LegalDocument({ icon, title, intro, effectiveDate, html }: Props) {
  return (
    <>
      <Header />
      <main className="min-h-screen bg-gradient-to-b from-gray-950 via-indigo-950/20 to-gray-950">
        <div className="max-w-4xl mx-auto px-4 py-20">
          <div className="text-center mb-12">
            <div className="w-16 h-16 bg-indigo-500/20 rounded-full mx-auto mb-6 flex items-center justify-center text-3xl border border-indigo-500/30">
              {icon}
            </div>
            <h1 className="text-4xl md:text-6xl font-bold mb-6">
              <span className="bg-gradient-to-r from-indigo-400 via-purple-400 to-pink-400 bg-clip-text text-transparent">
                {title}
              </span>
            </h1>
            <p className="text-lg text-slate-300 max-w-3xl mx-auto mb-2">{intro}</p>
            <p className="text-sm text-slate-500">Effective {effectiveDate}</p>
          </div>

          <article
            className={[
              "bg-gradient-to-br from-slate-900/50 to-indigo-900/20 border border-slate-700/50 rounded-xl p-6 md:p-10",
              "text-slate-300 leading-relaxed",
              "[&_h2]:text-2xl [&_h2]:font-bold [&_h2]:text-white [&_h2]:mt-12 [&_h2]:mb-4 [&_h2:first-child]:mt-0",
              "[&_p]:mb-4 [&_strong]:text-white [&_strong]:font-semibold",
              "[&_ul]:list-disc [&_ul]:pl-6 [&_ul]:mb-4 [&_li]:mb-2",
              "[&_a]:text-cyan-400 [&_a:hover]:underline",
              "[&_.legal-table]:overflow-x-auto [&_.legal-table]:mb-6",
              "[&_table]:w-full [&_table]:text-sm [&_table]:border-collapse",
              "[&_th]:text-left [&_th]:text-indigo-300 [&_th]:font-semibold [&_th]:border-b [&_th]:border-slate-600 [&_th]:p-3",
              "[&_td]:align-top [&_td]:border-b [&_td]:border-slate-700/50 [&_td]:p-3",
            ].join(" ")}
            dangerouslySetInnerHTML={{ __html: html }}
          />

          <p className="mt-10 text-center text-sm text-slate-500">
            See also:{" "}
            <Link href="/eula" className="text-cyan-400 hover:underline">EULA</Link>
            {" · "}
            <Link href="/privacy" className="text-cyan-400 hover:underline">Privacy Policy</Link>
            {" · "}
            <Link href="/terms" className="text-cyan-400 hover:underline">Website Terms of Use</Link>
          </p>
        </div>
      </main>
      <Footer />
    </>
  );
}
