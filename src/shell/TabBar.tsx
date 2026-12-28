import type { ReactNode } from "react";
import { CalendarDays, Home, Library, Plus, Settings2 } from "lucide-react";
import { go, useView } from "../lib/nav";

function Tab({ label, icon, current, onClick }: { label: string; icon: ReactNode; current: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-current={current ? "page" : undefined}
      onClick={onClick}
      className={`cursor-target relative flex min-h-11 min-w-11 flex-1 flex-col items-center justify-center gap-1 outline-offset-[-2px] focus-visible:outline-2 focus-visible:outline-accent short:flex-row short:gap-2 ${current ? "text-heading" : "text-muted"}`}
    >
      {current ? <span aria-hidden="true" className="absolute inset-x-3 top-0 h-0.5 bg-accent" /> : null}
      {icon}
      <span className="text-[11px] leading-none font-medium">{label}</span>
    </button>
  );
}

/** Phone-only primary navigation; the header's menu button opens the drawer. App sets `--tabbar-h` to match. */
export function TabBar({ drawerOpen }: { drawerOpen: boolean }) {
  const view = useView();
  const newSession = () => {
    go({ kind: "home" });
    // Home may not be mounted yet; let it render before asking it to focus the composer.
    requestAnimationFrame(() => window.dispatchEvent(new CustomEvent("anvil:new-session")));
  };
  const at = (kind: string) => !drawerOpen && view.kind === kind;
  const icon = { size: 20, strokeWidth: 1.8, "aria-hidden": true } as const;
  return (
    <nav
      aria-label="Primary"
      className="pb-safe fixed inset-x-0 bottom-0 z-[1500] box-content flex h-(--tabbar-base) border-t border-[var(--shell-border)] bg-bg/90 backdrop-blur-xl min-[968px]:hidden"
    >
      <Tab label="Home" icon={<Home {...icon} />} current={at("home")} onClick={() => go({ kind: "home" })} />
      <Tab label="Sessions" icon={<Library {...icon} />} current={at("library")} onClick={() => go({ kind: "library" })} />
      <Tab label="New" icon={<Plus {...icon} />} current={false} onClick={newSession} />
      <Tab label="Calendar" icon={<CalendarDays {...icon} />} current={at("calendar")} onClick={() => go({ kind: "calendar" })} />
      <Tab label="Settings" icon={<Settings2 {...icon} />} current={at("settings")} onClick={() => go({ kind: "settings" })} />
    </nav>
  );
}
