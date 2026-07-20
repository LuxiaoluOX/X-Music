import type { Route } from "./+types/invitations";
import { data, Form, Link } from "react-router";
import { requireAuthenticatedUser, requireSameOrigin } from "../lib/authorization.server";
import { db } from "../lib/db.server";
import { respondToInvitation, WorkspaceServiceError } from "../lib/workspace.server";

export async function loader({ request }: Route.LoaderArgs) {
  const user = await requireAuthenticatedUser(request);
  const invitations = await db.workspaceMembership.findMany({
    where: { userId: user.id, status: "INVITED" },
    include: { workspace: true, invitedBy: { select: { displayName: true } }, roles: { include: { role: true } } },
    orderBy: { invitedAt: "desc" },
  });
  return { invitations, now: new Date() };
}

export async function action({ request }: Route.ActionArgs) {
  requireSameOrigin(request);
  const user = await requireAuthenticatedUser(request);
  const form = await request.formData();
  const membershipId = String(form.get("membershipId") ?? "");
  const intent = form.get("intent");
  try {
    await respondToInvitation({ membershipId, userId: user.id, accept: intent === "accept", request });
    return { ok: true };
  } catch (error) {
    return data({ ok: false, error: error instanceof WorkspaceServiceError ? error.message : "Unable to update the invitation." }, { status: 400 });
  }
}

export default function Invitations({ loaderData, actionData }: Route.ComponentProps) {
  return (
    <main className="min-h-screen bg-[#050914] px-6 py-10 text-white">
      <div className="mx-auto max-w-3xl">
        <Link className="text-sm text-white/45 hover:text-white" to="/admin">← Workspaces</Link>
        <h1 className="mt-8 text-4xl font-semibold">Workspace invitations</h1>
        <p className="mt-3 text-white/45">Invitations expire after 14 days. Access begins only after you accept.</p>
        {actionData && !actionData.ok && "error" in actionData ? <p className="mt-6 rounded-2xl bg-red-500/10 px-4 py-3 text-sm text-red-200">{actionData.error}</p> : null}
        <div className="mt-8 space-y-4">
          {loaderData.invitations.map((invitation) => {
            const expired = Boolean(invitation.invitationExpiresAt && invitation.invitationExpiresAt <= loaderData.now);
            return <article className="rounded-3xl border border-white/8 bg-white/[0.045] p-6" key={invitation.id}>
              <div className="flex flex-wrap items-start justify-between gap-5">
                <div><p className="text-xs uppercase tracking-widest text-[#7fd1ff]">{invitation.workspace.type}</p><h2 className="mt-2 text-2xl font-medium">{invitation.workspace.name}</h2><p className="mt-2 text-sm text-white/42">Invited by {invitation.invitedBy?.displayName ?? "a workspace administrator"} · {invitation.roles.map((item) => item.role.name).join(", ")}</p></div>
                {expired ? <span className="rounded-full bg-red-400/10 px-3 py-1 text-xs text-red-200">Expired</span> : <Form className="flex gap-2" method="post"><input name="membershipId" type="hidden" value={invitation.id} /><button className="rounded-xl border border-white/10 px-4 py-2 text-sm text-white/55 hover:text-white" name="intent" type="submit" value="decline">Decline</button><button className="rounded-xl bg-white px-4 py-2 text-sm font-medium text-[#07111f]" name="intent" type="submit" value="accept">Accept</button></Form>}
              </div>
            </article>;
          })}
          {loaderData.invitations.length === 0 ? <p className="rounded-3xl border border-dashed border-white/12 p-10 text-center text-white/40">No pending invitations.</p> : null}
        </div>
      </div>
    </main>
  );
}
