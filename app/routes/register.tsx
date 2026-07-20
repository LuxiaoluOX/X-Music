import type { Route } from "./+types/register";
import { data, Form, Link, redirect, useNavigation } from "react-router";
import {
  mergeGuestLibrary,
  registerUser,
  RegistrationError,
  safeReturnTo,
} from "../lib/auth.server";
import { requireSameOrigin } from "../lib/authorization.server";
import { createUserSession, getSessionUser } from "../lib/session.server";

export function meta() {
  return [{ title: "Create account | X Music" }];
}

export async function loader({ request }: Route.LoaderArgs) {
  const user = await getSessionUser(request);
  if (user?.passwordHash) return redirect(safeReturnTo(new URL(request.url).searchParams.get("returnTo")));
  return null;
}

export async function action({ request }: Route.ActionArgs) {
  requireSameOrigin(request);
  const formData = await request.formData();
  const username = readString(formData, "username");
  const displayName = readString(formData, "displayName");
  const phone = readString(formData, "phone");
  const password = readString(formData, "password");
  try {
    const guest = await getSessionUser(request);
    const account = await registerUser({ username, displayName, phone, password });
    if (guest && guest.id !== account.id) await mergeGuestLibrary(guest.id, account.id);
    return redirect(safeReturnTo(new URL(request.url).searchParams.get("returnTo")), {
      headers: { "Set-Cookie": await createUserSession(request, account.id) },
    });
  } catch (error) {
    return data(
      {
        error: error instanceof RegistrationError ? error.message : "Unable to create the account.",
        values: { username, displayName, phone },
      },
      { status: 400 },
    );
  }
}

export default function Register({ actionData }: Route.ComponentProps) {
  const navigation = useNavigation();
  const pending = navigation.state !== "idle";
  return (
    <main className="relative flex min-h-screen items-center justify-center overflow-hidden bg-[#07111f] px-6 py-12 text-white">
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_20%_10%,rgba(57,109,255,0.28),transparent_32%),radial-gradient(circle_at_85%_75%,rgba(255,112,77,0.2),transparent_28%),linear-gradient(180deg,#09101b_0%,#030712_100%)]" />
      <section className="relative w-full max-w-lg rounded-[32px] border border-white/10 bg-white/7 p-7 shadow-[0_40px_140px_rgba(0,0,0,0.5)] backdrop-blur-xl sm:p-9">
        <Link className="text-sm text-white/55 transition hover:text-white" to="/">Back to player</Link>
        <p className="mt-8 text-sm uppercase tracking-[0.3em] text-white/45">X Music account</p>
        <h1 className="mt-3 text-3xl font-semibold tracking-tight">Create your account.</h1>
        <p className="mt-3 text-sm leading-6 text-white/58">Your account can listen normally and accept workspace invitations later.</p>
        <Form className="mt-8 grid gap-5 sm:grid-cols-2" method="post">
          <Field label="Username" name="username" defaultValue={actionData?.values.username} placeholder="music_editor" required />
          <Field label="Display name" name="displayName" defaultValue={actionData?.values.displayName} placeholder="Your name" required />
          <Field label="Phone (optional)" name="phone" defaultValue={actionData?.values.phone} placeholder="+8613800000000" />
          <Field label="Password" name="password" placeholder="At least 12 characters" required type="password" />
          {actionData?.error ? <p className="sm:col-span-2 rounded-2xl border border-[#ff8868]/25 bg-[#ff8868]/10 px-4 py-3 text-sm text-[#ffc4b5]">{actionData.error}</p> : null}
          <button className="sm:col-span-2 rounded-2xl bg-white px-5 py-3.5 font-medium text-[#07111f] transition hover:bg-white/90 disabled:opacity-55" disabled={pending} type="submit">
            {pending ? "Creating account" : "Create account"}
          </button>
        </Form>
        <p className="mt-6 text-center text-xs text-white/45">Already have an account? <Link className="text-white/70 hover:text-white" to="/login">Sign in</Link>.</p>
      </section>
    </main>
  );
}

function Field(props: { label: string; name: string; placeholder: string; required?: boolean; type?: string; defaultValue?: string }) {
  const { label, ...inputProps } = props;
  return (
    <label className="block space-y-2">
      <span className="text-sm text-white/70">{label}</span>
      <input {...inputProps} className="w-full rounded-2xl border border-white/10 bg-black/20 px-4 py-3.5 text-white outline-none placeholder:text-white/30 focus:border-white/35" maxLength={128} />
    </label>
  );
}

function readString(formData: FormData, key: string) {
  const value = formData.get(key);
  return typeof value === "string" ? value.trim() : "";
}
