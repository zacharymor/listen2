import Link from "next/link";
import { redirect } from "next/navigation";
import { GoogleButton } from "../components/buttons";
import { getSession, isLoginConfigured } from "../lib/auth";
import { loginErrorMessage } from "../lib/errors";

export default async function Home({ searchParams }: PageProps<"/">) {
  if (await getSession()) redirect("/dashboard");
  const { error } = await searchParams;
  const message = loginErrorMessage(typeof error === "string" ? error : undefined);

  return (
    <main className="home">
      <h1>listen2</h1>
      <div className="home-action">
        <p className="lead">Sign up with Google, then connect your Spotify account.</p>
        {message && <p role="alert" className="notice">{message}</p>}
        {isLoginConfigured() ? (
          <GoogleButton />
        ) : (
          <p className="notice">Sign-up opens soon.</p>
        )}
        <Link href="/stems">Try the stem splitter demo</Link>
      </div>
    </main>
  );
}
