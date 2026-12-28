"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { authClient } from "../lib/auth-client";
import {
  loadSpotifySdk,
  moveHere,
  playSong,
  readPlayerState,
  SpotifyError,
  type LocalPlayback,
  type Song,
} from "../lib/spotify-player";

type Status = "off" | "connecting" | "ready" | "needs-permission" | "needs-premium" | "unsupported" | "failed";

// Turns this browser tab into a Spotify device.
export function useSpotifyPlayer(accountId: string, enabled: boolean) {
  const player = useRef<Spotify.Player | null>(null);
  const deviceId = useRef<string | null>(null);
  const [status, setStatus] = useState<Status>(enabled ? "connecting" : "off");
  const [local, setLocal] = useState<LocalPlayback | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const getToken = useCallback(async () => {
    // Refreshes the token first if it has expired.
    const { data } = await authClient.getAccessToken({ accountId });
    if (!data?.accessToken) throw new Error("No Spotify access token");
    return data.accessToken;
  }, [accountId]);

  useEffect(() => {
    if (!enabled) return setStatus("off");
    let ended = false;
    setStatus("connecting");

    async function connect() {
      const { Player } = await loadSpotifySdk();
      if (ended) return;
      const current = new Player({
        name: "listen2",
        volume: 0.8,
        enableMediaSession: true,
        getOAuthToken: (callback) => {
          getToken().then(callback, () => !ended && setStatus("failed"));
        },
      });
      player.current = current;

      const on = (next: Status) => () => !ended && setStatus(next);
      current.addListener("ready", ({ device_id }) => {
        deviceId.current = device_id;
        on("ready")();
      });
      current.addListener("not_ready", on("connecting"));
      current.addListener("authentication_error", on("needs-permission"));
      current.addListener("account_error", on("needs-premium"));
      current.addListener("initialization_error", on("unsupported"));
      current.addListener("playback_error", () => !ended && setProblem("Spotify couldn’t play that song."));
      current.addListener("autoplay_failed", () => !ended && setProblem("Your browser paused the music. Press play to start it."));
      current.addListener("player_state_changed", (state) => {
        if (ended) return;
        setLocal(readPlayerState(state));
        if (state && !state.paused) setProblem(null);
      });
      if (!(await current.connect())) on("failed")();
    }

    connect().catch(() => !ended && setStatus("failed"));
    return () => {
      ended = true;
      player.current?.disconnect();
      player.current = null;
      deviceId.current = null;
      setLocal(null);
    };
  }, [enabled, getToken]);

  async function start(send: (token: string, deviceId: string) => Promise<void>) {
    if (!player.current || !deviceId.current) return;
    setProblem(null);
    // Browsers only allow sound that begins with a tap, so this has to come before any waiting.
    player.current.activateElement();
    try {
      await send(await getToken(), deviceId.current);
    } catch (error) {
      setProblem(startMessage(error));
    }
  }

  async function control(action: (player: Spotify.Player) => Promise<void>) {
    try {
      if (player.current) await action(player.current);
    } catch {
      setProblem("That didn’t work. Please try again.");
    }
  }

  return {
    status,
    local,
    problem,
    getToken,
    moveHere: () => start(moveHere),
    play: (song: Song) => start((token, device) => playSong(token, device, song)),
    toggle: () => control((p) => p.togglePlay()),
    next: () => control((p) => p.nextTrack()),
    previous: () => control((p) => p.previousTrack()),
  };
}

function startMessage(error: unknown) {
  if (error instanceof SpotifyError && error.status === 429) return "Spotify is busy. Try again in a minute.";
  if (error instanceof SpotifyError && error.status === 403) return "Spotify wouldn’t play that here. Playing music needs Spotify Premium.";
  return "Spotify couldn’t start the music. Please try again.";
}
