import { HeadContent, Link, Outlet, createRootRoute } from "@tanstack/react-router";
import { Toaster } from "sonner";
import { AppShell } from "../components/eco/AppShell";
import { LiveProvider } from "../lib/eco/live";
import { SettingsProvider } from "../lib/eco/settings";

function NotFound() {
  return (
    <div className="surface mx-auto mt-16 max-w-md p-8 text-center">
      <h1 className="text-5xl font-semibold">404</h1>
      <p className="mt-3 text-sm text-muted-foreground">This page does not exist.</p>
      <Link to="/" className="tactile lit mt-6 inline-flex h-10 items-center rounded-full px-5 text-sm font-semibold">
        Back to overview
      </Link>
    </div>
  );
}

export const Route = createRootRoute({
  component: Root,
  notFoundComponent: NotFound,
});

function Root() {
  return (
    <SettingsProvider>
      <LiveProvider>
        <HeadContent />
        <AppShell>
          <Outlet />
        </AppShell>
        <Toaster position="bottom-right" theme="dark" richColors closeButton />
      </LiveProvider>
    </SettingsProvider>
  );
}
