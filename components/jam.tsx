"use client";

import { QRCodeSVG } from "qrcode.react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { authClient } from "../lib/auth-client";
import { parseJamLink } from "../lib/jam";

const POLL_MS = 10_000;

// Spotify has no API for Jams: listen2 cannot start one, find its link, or tell whether it is
// still going. The QR code is made from the invite link the person pastes here.
export function Jam({ initial }: { initial: string | null }) {
  const [link, setLink] = useState(initial);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Counts saves, so that a check that started before a save cannot undo it.
  const saves = useRef(0);

  // Picks up a link saved on another device, such as a phone.
  useEffect(() => {
    async function check() {
      if (document.hidden) return;
      const before = saves.current;
      try {
        const { data } = await authClient.getSession();
        if (data && before === saves.current) setLink(data.user.jamLink ?? null);
      } catch {
        // Offline: keep the current QR code and try again.
      }
    }
    const timer = setInterval(check, POLL_MS);
    document.addEventListener("visibilitychange", check);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, []);

  async function save(next: string | null) {
    saves.current++;
    setBusy(true);
    setError(null);
    let ok = false;
    try {
      ok = !(await authClient.updateUser({ jamLink: next })).error;
    } catch {
      // Network failure: handled the same way as an error response.
    }
    saves.current++;
    setBusy(false);
    if (!ok) return setError("That didn’t work. Please try again.");
    setLink(next);
    setEditing(false);
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const next = parseJamLink(String(new FormData(event.currentTarget).get("link")));
    if (next) save(next);
    else setError("That isn’t a Jam invite link. In Spotify, open your Jam and tap Invite, then Share link.");
  }

  return (
    <section className="jam" aria-label="Spotify Jam">
      {link && !editing ? (
        <>
          <QRCodeSVG className="jam-qr" value={link} size={240} marginSize={4} title="QR code to join the Jam" />
          <h2>Scan to join the Jam</h2>
          <p>Jam ended? Start a new one in Spotify and replace the link.</p>
          <div className="row">
            <button type="button" className="button-text" disabled={busy} onClick={() => setEditing(true)}>
              Replace link
            </button>
            <button type="button" className="button-text" disabled={busy} onClick={() => save(null)}>
              Remove
            </button>
          </div>
        </>
      ) : (
        <form onSubmit={submit}>
          <h2>{link ? "Replace the Jam link" : "Let people join your Jam"}</h2>
          <p>Start a Jam in Spotify, tap Invite, then Share link. Paste the link here to show its QR code.</p>
          <input name="link" aria-label="Jam invite link" placeholder="https://spotify.link/…" autoComplete="off" required />
          <div className="row">
            <button className="button button-solid" disabled={busy}>Show QR code</button>
            {link && (
              <button
                type="button"
                className="button-text"
                onClick={() => {
                  setEditing(false);
                  setError(null);
                }}
              >
                Cancel
              </button>
            )}
          </div>
        </form>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
