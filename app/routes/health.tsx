import type { Route } from "./+types/health";

export function loader() {
  return Response.json({
    status: "ok",
    service: "X-Music",
  });
}

export default function HealthRoute({}: Route.ComponentProps) {
  return null;
}
