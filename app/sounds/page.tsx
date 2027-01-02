import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { SoundLibrary } from "../../components/sound-library";
import { getSession } from "../../lib/auth";
import { listSongs } from "../../lib/songs";

export const metadata: Metadata = { title: "Sound match · listen2" };

export default async function Sounds() {
  const session = await getSession();
  if (!session) redirect("/");
  return (
    <>
      <header className="bar">
        <Link href="/" className="wordmark">listen2</Link>
        <Link href="/stems">Stem splitter</Link>
      </header>
      <main className="account stems-page">
        <h1>Find songs that sound alike</h1>
        <p className="lead">Add your own audio files. listen2 listens to each one and matches it by sound.</p>
        <SoundLibrary initial={await listSongs(session.user.id)} />
      </main>
    </>
  );
}
