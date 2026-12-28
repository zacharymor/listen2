import { getAuth, isLoginConfigured } from "../../../../lib/auth";

function handler(request: Request) {
  if (!isLoginConfigured()) {
    return Response.json({ message: "Sign-in is not set up yet." }, { status: 503 });
  }
  return getAuth().handler(request);
}

export { handler as GET, handler as POST };
