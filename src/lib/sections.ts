// The app's places, the tabs inside them, and where every old address lands. The owner asked for a
// revamp once the tabs had piled up: a phone shows Today, Make, Channel and Creators (the creators they
// want to be like, given a tab of their own), and More holds the rest.

export type NavItem = { path: string; label: string; icon: string };
export type TabItem = { key: string; label: string };

/** The sections, in the order they are listed. The first DOCK sit in the phone's bottom bar; the rest open from More. */
export const NAV: NavItem[] = [
  { path: "/", label: "Today", icon: "home" },
  { path: "/ideas", label: "Make", icon: "ideas" },
  { path: "/channel", label: "Channel", icon: "overview" },
  { path: "/creators", label: "Creators", icon: "creators" },
  { path: "/research", label: "Research", icon: "research" },
  { path: "/playbook", label: "Playbook", icon: "playbook" },
  { path: "/goals", label: "Goals", icon: "goals" },
  { path: "/comments", label: "Comments", icon: "comments" },
  { path: "/settings", label: "Settings", icon: "settings" },
];
export const DOCK = 4;

export const MAKE_TABS: TabItem[] = [{ key: "", label: "Notebook" }, { key: "board", label: "Board" }, { key: "swings", label: "Swings" }];
export const CHANNEL_TABS: TabItem[] = [{ key: "", label: "Videos" }, { key: "charts", label: "Charts" }, { key: "recap", label: "Recap" }, { key: "games", label: "By game" }];
export const CREATORS_TABS: TabItem[] = [{ key: "", label: "Variety" }, { key: "games", label: "By game" }];
export const PLAYBOOK_TABS: TabItem[] = [{ key: "", label: "Templates" }, { key: "lines", label: "Lines to remember" }, { key: "scripts", label: "My scripts" }];

// Pages that moved, keyed by section or section/page. A target may carry its own query, added after the old one's.
const MOVED: Record<string, string> = {
  "videos": "/channel",
  "videos/tests": "/channel/tests",
  "videos/games": "/channel/games",
  "videos/funnel": "/channel/games?open=funnel",
  "stats": "/channel/charts",
  "stats/recap": "/channel/recap",
  "stats/games": "/channel/games",
  "stats/funnel": "/channel/games?open=funnel",
  "recap": "/channel/recap",
  "notes": "/playbook/lines",
  "ideas/planner": "/ideas/board?view=date",
  "ideas/templates": "/playbook",
  "ideas/notebook": "/ideas",
  "research/channels": "/creators",
};

/** Where an old address now lives, with every parameter it had kept; null when the page did not move. */
export function redirectFor(section: string, sub: string, query: URLSearchParams): string | null {
  // A page of a section that moved as a whole (an old Stats page, say) goes with its section.
  const found = (sub ? MOVED[`${section}/${sub}`] : undefined) ?? MOVED[section];
  if (!found) return null;
  const [path, own = ""] = found.split("?");
  const merged = new URLSearchParams(query);
  for (const [k, v] of new URLSearchParams(own)) merged.set(k, v);
  const text = merged.toString();
  return text ? `${path}?${text}` : path;
}
