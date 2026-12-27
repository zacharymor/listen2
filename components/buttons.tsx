"use client";

import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { authClient } from "../lib/auth-client";

type Result = { error: { message?: string } | null };

function ActionButton({
  className,
  action,
  keepBusy = false,
  children,
}: {
  className: string;
  action: () => Promise<Result>;
  // Stay disabled after success because the browser is leaving the page.
  keepBusy?: boolean;
  children: ReactNode;
}) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  async function run() {
    setBusy(true);
    setFailed(false);
    let ok = false;
    try {
      ok = !(await action()).error;
    } catch {
      // Network failure: handled the same way as an error response.
    }
    setFailed(!ok);
    if (!ok || !keepBusy) setBusy(false);
  }

  return (
    <span className="action">
      <button type="button" className={className} onClick={run} disabled={busy}>
        {children}
      </button>
      {failed && <span role="alert">That didn&rsquo;t work. Please try again.</span>}
    </span>
  );
}

export function GoogleButton() {
  return (
    <ActionButton
      className="button button-google"
      keepBusy
      action={() =>
        authClient.signIn.social({ provider: "google", callbackURL: "/dashboard", errorCallbackURL: "/" })
      }
    >
      <svg viewBox="0 0 48 48" width="20" height="20" aria-hidden="true">
        <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
        <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
        <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
        <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
      </svg>
      Continue with Google
    </ActionButton>
  );
}

export function ConnectSpotifyButton({ label }: { label: string }) {
  return (
    <ActionButton
      className="button button-solid"
      keepBusy
      action={() =>
        authClient.linkSocial({ provider: "spotify", callbackURL: "/dashboard", errorCallbackURL: "/dashboard" })
      }
    >
      {label}
    </ActionButton>
  );
}

export function DisconnectSpotifyButton({ accountId }: { accountId: string }) {
  const router = useRouter();
  return (
    <ActionButton
      className="button button-quiet"
      action={async () => {
        const result = await authClient.unlinkAccount({ accountId });
        if (!result.error) {
          router.replace("/dashboard");
          router.refresh();
        }
        return result;
      }}
    >
      Disconnect Spotify
    </ActionButton>
  );
}

export function SignOutButton() {
  const router = useRouter();
  return (
    <ActionButton
      className="button-text"
      action={async () => {
        const result = await authClient.signOut();
        if (!result.error) {
          router.replace("/");
          router.refresh();
        }
        return result;
      }}
    >
      Sign out
    </ActionButton>
  );
}
