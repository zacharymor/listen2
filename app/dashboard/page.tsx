import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ConnectSpotifyButton, DisconnectSpotifyButton, SignOutButton } from "../../components/buttons";
import { Jam } from "../../components/jam";
import { NowPlaying } from "../../components/now-playing";
import { getSession, isSpotifyConfigured } from "../../lib/auth";
import { spotifyErrorMessage } from "../../lib/errors";
import { getNowPlaying, getSpotifyConnection } from "../../lib/spotify";

export const metadata: Metadata = { title: "Your account · listen2" };

export default async function Dashboard({ searchParams }: PageProps<"/dashboard">) {
  const session = await getSession();
  if (!session) redirect("/");
  const { error } = await searchParams;
  const connection = await getSpotifyConnection();
  const message =
    connection.status === "connected"
      ? null
      : spotifyErrorMessage(typeof error === "string" ? error : undefined);

  return (
    <>
      <header className="bar">
        <span className="wordmark">listen2</span>
        <Link href="/stems">Stem splitter</Link>
        <span className="who">{session.user.email}</span>
        <SignOutButton />
      </header>
      <main className="account">
        {message && <p role="alert" className="notice">{message}</p>}

        {connection.status === "none" && (
          <>
            <h1>Hi {session.user.name.split(" ")[0]}, connect your Spotify</h1>
            <p className="lead">
              Spotify will ask you to approve listen2. You can disconnect at any time.
            </p>
            {isSpotifyConfigured() ? (
              <ConnectSpotifyButton label="Connect Spotify" />
            ) : (
              <p className="notice">Connecting Spotify opens soon.</p>
            )}
          </>
        )}

        {connection.status === "connected" && (
          <>
            <div className="stage">
              <div className="stage-song">
                <NowPlaying
                  initial={await getNowPlaying()}
                  accountId={connection.accountId}
                  canPlay={connection.canPlay}
                />
              </div>
              <Jam initial={session.user.jamLink ?? null} />
            </div>
            <div className="linked">
              <p>
                Connected to Spotify as{" "}
                {connection.url ? <a href={connection.url}>{connection.name}</a> : connection.name}
              </p>
              <DisconnectSpotifyButton accountId={connection.accountId} />
            </div>
          </>
        )}

        {connection.status === "expired" && (
          <>
            <h1>Reconnect your Spotify</h1>
            <p className="lead">Spotify stopped accepting our access to your account.</p>
            <div className="row">
              <ConnectSpotifyButton label="Reconnect Spotify" />
              <DisconnectSpotifyButton accountId={connection.accountId} />
            </div>
          </>
        )}

        {connection.status === "unavailable" && (
          <>
            <h1>Spotify isn&rsquo;t responding</h1>
            <p className="lead">Your account is still connected. Refresh in a minute to check again.</p>
            <DisconnectSpotifyButton accountId={connection.accountId} />
          </>
        )}
      </main>
    </>
  );
}
