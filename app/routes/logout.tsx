import type { Route } from "./+types/logout";
import { Form, redirect } from "react-router";
import { destroyUserSession } from "../lib/session.server";
import { requireSameOrigin } from "../lib/authorization.server";

export async function action({ request }: Route.ActionArgs) {
  requireSameOrigin(request);
  return redirect("/", {
    headers: {
      "Set-Cookie": await destroyUserSession(request),
    },
  });
}

export default function Logout() {
  return (
    <main className="flex min-h-screen items-center justify-center bg-[#07111f] px-6 text-white">
      <Form className="rounded-[32px] border border-white/10 bg-white/7 p-8 text-center" method="post">
        <h1 className="text-2xl font-semibold">Sign out of X Music?</h1>
        <button className="mt-6 rounded-2xl bg-white px-5 py-3 text-[#07111f]" type="submit">
          Sign out
        </button>
      </Form>
    </main>
  );
}
