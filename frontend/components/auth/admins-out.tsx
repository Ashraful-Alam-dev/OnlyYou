import { Suspense } from "react";
import { redirectAdmins } from "@/lib/session";

/**
 * Drop into a page that admins have no use for (the homepage, log in, sign up): a signed-in
 * admin goes straight to /admin. Renders nothing; its own boundary keeps the page static.
 */
export function AdminsOut() {
  return (
    <Suspense fallback={null}>
      <Redirect />
    </Suspense>
  );
}

async function Redirect() {
  await redirectAdmins();
  return null;
}
