export function loader() {
  return Response.json({
    status: "ok",
    service: "X-Music",
    version: process.env.APP_VERSION ?? "unknown",
  });
}
