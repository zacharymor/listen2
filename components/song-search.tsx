"use client";

import { useState, type FormEvent } from "react";
import { searchSongs, type Song } from "../lib/spotify-player";

export function SongSearch({
  getToken,
  onPlay,
  canPlay,
}: {
  getToken: () => Promise<string>;
  onPlay: (song: Song) => void;
  canPlay: boolean;
}) {
  const [query, setQuery] = useState("");
  const [songs, setSongs] = useState<Song[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  async function search(event: FormEvent) {
    event.preventDefault();
    if (!query.trim()) return;
    setBusy(true);
    setFailed(false);
    try {
      setSongs(await searchSongs(await getToken(), query.trim()));
    } catch {
      setFailed(true);
    }
    setBusy(false);
  }

  return (
    <section className="search" aria-label="Find a song">
      <form onSubmit={search} role="search">
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Song or artist"
          aria-label="Song or artist"
          enterKeyHint="search"
        />
        <button type="submit" className="button button-solid" disabled={busy}>Search</button>
      </form>
      {failed && <p role="alert" className="notice">Search didn&rsquo;t work. Please try again.</p>}
      {songs?.length === 0 && <p role="status">No songs found.</p>}
      {songs && songs.length > 0 && (
        <>
          <ul>
            {songs.map((song) => (
              <li key={song.uri}>
                <button
                  type="button"
                  className="result"
                  onClick={() => onPlay(song)}
                  disabled={!canPlay}
                  aria-label={`Play ${song.title} by ${song.byline}`}
                >
                  {song.image && <img src={song.image} alt="" />}
                  <span>
                    <strong>{song.title}</strong>
                    <span>{song.byline}</span>
                  </span>
                </button>
                {song.url && (
                  <a href={song.url} target="_blank" rel="noreferrer" aria-label={`Open ${song.title} on Spotify`}>
                    Open
                  </a>
                )}
              </li>
            ))}
          </ul>
          <img className="spotify-logo" src="/spotify-logo.svg" alt="Results from Spotify" />
        </>
      )}
    </section>
  );
}
