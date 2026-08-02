import type { Route } from "./+types/route";
import { data, Form, Link, redirect, useNavigation } from "react-router";
import { authenticateUser, mergeGuestLibrary, safeReturnTo } from "~/lib/auth.server";
import {
  createUserSession,
  getSessionUser,
} from "~/lib/session.server";
import { requireSameOrigin } from "~/lib/authorization.server";
import {
  clearSuccessfulLoginThrottle,
  createLoginThrottleKeys,
  getLoginThrottleState,
  recordFailedLoginAttempt,
} from "~/lib/login-throttle.server";

const INVALID_CREDENTIALS = "The account, phone number, or password is incorrect.";

export function meta() {
  return [{ title: "Sign in | X Music" }];
}

export async function loader({ request }: Route.LoaderArgs) {
  const user = await getSessionUser(request);
  if (user?.passwordHash) {
    return redirect(safeReturnTo(new URL(request.url).searchParams.get("returnTo")));
  }
  return null;
}

export async function action({ request }: Route.ActionArgs) {
  requireSameOrigin(request);
  const formData = await request.formData();
  const identifier = readFormString(formData, "identifier");
  const password = readFormString(formData, "password");

  if (!identifier || !password || identifier.length > 80 || password.length > 128) {
    return data(
      {
        error: "Enter a valid account name or phone number and password.",
        identifier,
      },
      { status: 400 },
    );
  }

  const throttleKeys = createLoginThrottleKeys(request, identifier);
  const throttleState = await getLoginThrottleState(throttleKeys);
  if (throttleState.blocked) return throttledLoginResponse(identifier, throttleState.retryAfterSeconds);

  const account = await authenticateUser(identifier, password);
  if (!account) {
    const failedState = await recordFailedLoginAttempt(throttleKeys);
    if (failedState.blocked) return throttledLoginResponse(identifier, failedState.retryAfterSeconds);
    return data(
      {
        error: INVALID_CREDENTIALS,
        identifier,
      },
      { status: 400 },
    );
  }

  await clearSuccessfulLoginThrottle(throttleKeys);

  const currentUser = await getSessionUser(request);
  if (currentUser && currentUser.id !== account.id) {
    await mergeGuestLibrary(currentUser.id, account.id);
  }

  return redirect(safeReturnTo(new URL(request.url).searchParams.get("returnTo")), {
    headers: {
      "Set-Cookie": await createUserSession(request, account.id),
    },
  });
}

function throttledLoginResponse(identifier: string, retryAfterSeconds: number) {
  return data(
    { error: INVALID_CREDENTIALS, identifier },
    {
      status: 429,
      headers: { "Retry-After": String(retryAfterSeconds) },
    },
  );
}

export default function Login({ actionData }: Route.ComponentProps) {
  const navigation = useNavigation();
  const isSubmitting = navigation.formAction === "/login";

  return (
    <main className="relative flex min-h-screen items-center justify-center overflow-hidden bg-[#07111f] px-6 py-12 text-white">
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_20%_10%,rgba(57,109,255,0.28),transparent_32%),radial-gradient(circle_at_85%_75%,rgba(255,112,77,0.2),transparent_28%),linear-gradient(180deg,#09101b_0%,#030712_100%)]" />
      <section className="relative w-full max-w-md rounded-[32px] border border-white/10 bg-white/7 p-7 shadow-[0_40px_140px_rgba(0,0,0,0.5)] backdrop-blur-xl sm:p-9">
        <Link className="text-sm text-white/55 transition hover:text-white" to="/">
          Back to player
        </Link>
        <p className="mt-10 text-sm uppercase tracking-[0.3em] text-white/45">X Music account</p>
        <h1 className="mt-3 text-3xl font-semibold tracking-tight">Keep your music with you.</h1>
        <p className="mt-3 text-sm leading-6 text-white/58">
          Sign in with your account name or phone number. Your guest favorites, history, and playlists will move with you.
        </p>

        <Form className="mt-8 space-y-5" method="post">
          <label className="block space-y-2">
            <span className="text-sm text-white/70">Account or phone</span>
            <input
              autoComplete="username"
              autoFocus
              className="w-full rounded-2xl border border-white/10 bg-black/20 px-4 py-3.5 text-white outline-none placeholder:text-white/30 focus:border-white/35"
              defaultValue={actionData?.identifier ?? ""}
              maxLength={80}
              name="identifier"
              placeholder="Account name or +86 phone"
              required
            />
          </label>
          <label className="block space-y-2">
            <span className="text-sm text-white/70">Password</span>
            <input
              autoComplete="current-password"
              className="w-full rounded-2xl border border-white/10 bg-black/20 px-4 py-3.5 text-white outline-none placeholder:text-white/30 focus:border-white/35"
              maxLength={128}
              name="password"
              placeholder="Your password"
              required
              type="password"
            />
          </label>

          {actionData?.error ? (
            <p className="rounded-2xl border border-[#ff8868]/25 bg-[#ff8868]/10 px-4 py-3 text-sm text-[#ffc4b5]">
              {actionData.error}
            </p>
          ) : null}

          <button
            className="w-full rounded-2xl bg-white px-5 py-3.5 font-medium text-[#07111f] transition hover:bg-white/90 disabled:opacity-55"
            disabled={isSubmitting}
            type="submit"
          >
            {isSubmitting ? "Signing in" : "Sign in"}
          </button>
        </Form>

        <p className="mt-6 text-center text-xs leading-5 text-white/38">
          New here? <Link className="text-white/70 hover:text-white" to="/register">Create an account</Link>.
        </p>
      </section>
    </main>
  );
}

function readFormString(formData: FormData, key: string) {
  const value = formData.get(key);
  return typeof value === "string" ? value.trim() : "";
}
