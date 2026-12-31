import type { Metadata } from "next";
import Link from "next/link";
import { StemSplitter } from "../../components/stem-splitter";

export const metadata: Metadata = {
  title: "Stem splitter demo · listen2",
  description: "Paste a YouTube link and hear the song split into vocals, drums, bass and the rest.",
};

export default function Stems() {
  return (
    <>
      <header className="bar">
        <Link href="/" className="wordmark">
          listen2
        </Link>
      </header>
      <main className="account stems-page">
        <h1>Split a song into stems</h1>
        <p className="lead">
          Paste a YouTube link and listen2 sends a clip of it to Stem Fission, Meta&rsquo;s new open model on
          Hugging Face, which splits it into vocals, drums, bass and everything else.
        </p>
        <StemSplitter />
        <p className="fine-print">
          This is a demo. It uses Stem Fission&rsquo;s free public demo on Hugging Face, so it can be slow when the
          demo is busy. Only split music you have the right to use.
        </p>
      </main>
    </>
  );
}
