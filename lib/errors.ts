const SPOTIFY_MESSAGES: Record<string, string> = {
  access_denied: "You cancelled the Spotify connection. You can try again whenever you like.",
  account_already_linked_to_different_user:
    "That Spotify account is already connected to another listen2 account.",
  // Spotify refuses profile requests from people who are not on the app's user list.
  unable_to_get_user_info:
    "Spotify didn't let us read that account. While listen2 is in testing, your Spotify email has to be added to the test list first.",
};

export function spotifyErrorMessage(code: string | undefined) {
  if (!code) return null;
  return SPOTIFY_MESSAGES[code] ?? "Spotify didn't connect. Please try again.";
}

export function loginErrorMessage(code: string | undefined) {
  if (!code) return null;
  if (code === "access_denied") return "You cancelled the Google sign-in.";
  if (code === "unable_to_create_user" || code === "unable_to_create_session") {
    return "listen2 is private right now, and that account isn't on the list.";
  }
  return "Google sign-in didn't work. Please try again.";
}
