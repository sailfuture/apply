"use client";

import * as React from "react";
import Link from "next/link";
import Image from "next/image";
import { usePathname, useSearchParams } from "next/navigation";
import { UserButton } from "@clerk/nextjs";
import { ChevronDown } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { YearSelector } from "@/components/admin/year-selector";
import {
  NotificationBadge,
  useUnreadMessageCount,
} from "@/components/admin/messages-unread-badge";
import { SmsNotificationWatcher } from "@/components/admin/sms-notifications";
import { cn } from "@/lib/utils";
import { useWorkingYearId } from "@/lib/admin-year-memory";

interface AdminUser {
  id: string;
  email: string;
  name: string;
  role: string;
}

/** Which live counter, if any, renders as a blue badge beside a nav
 *  label. Only unread SMS today. */
type NavBadge = "messages";

interface NavLeaf {
  title: string;
  href: string;
  /** Path matcher used to decide active state. Defaults to `startsWith(href)`,
   *  but the dashboard ("/admin") needs an exact match so it doesn't light up
   *  on every sub-route. */
  matchExact?: boolean;
  badge?: NavBadge;
}

/** Either a plain link or a labeled dropdown of links. */
type NavItem =
  | NavLeaf
  | { title: string; children: NavLeaf[]; badge?: NavBadge };

const NAV_ITEMS: NavItem[] = [
  { title: "Dashboard", href: "/admin", matchExact: true },
  // Recruitment — the pre-application funnel. All Leads unifies the
  // four lead sources (inquiries, summer camp, liability-waiver
  // visits, TASCO) into one ratable list; the per-source pages keep
  // their full detail views.
  {
    title: "Recruitment",
    // Group-level badge for the same reason Parents has one: the
    // dropdown is collapsed by default, so a badge only on the
    // Messages leaf inside it would never be seen.
    badge: "messages",
    children: [
      { title: "All Leads", href: "/admin/all-leads" },
      // Texting for everyone NOT yet enrolled — leads plus families
      // still applying/registering. Lives under /admin/messages so
      // the unread-badge suppression + PWA start URL keep working.
      // Badge: the unread count is GLOBAL (both inboxes), so it shows
      // on both Messages leaves — a lead's text otherwise lights only
      // the enrolled page, where its thread doesn't exist. Per-mode
      // counts would need the unread API to classify stages.
      {
        title: "Messages",
        href: "/admin/messages/recruitment",
        badge: "messages",
      },
      // Automated follow-up texts: switch, preview, and history.
      { title: "Follow-ups", href: "/admin/follow-ups" },
      { title: "Campus Tours", href: "/admin/campus-tours" },
      { title: "Inquiries", href: "/admin/inquiries" },
      // Every camp's roster (Summer Camp, Spring Break Camp), one
      // camp and year at a time.
      { title: "Camps", href: "/admin/summer-camp" },
      { title: "Liability Waiver", href: "/admin/campus-visits" },
      { title: "Visit Form", href: "/admin/tasco-summer-visits" },
    ],
  },
  // Admissions — the apply-through-acceptance pipeline. Applications
  // folds in re-applications (with a `flow_type` pill on each row),
  // so there's no standalone Re-Applications item. Enrolled students
  // live under Enrollment.
  {
    title: "Admissions",
    children: [
      { title: "Pipeline", href: "/admin/pipeline" },
      { title: "Applications", href: "/admin/applications" },
      { title: "Registrations", href: "/admin/registrations" },
    ],
  },
  // Enrollment — everything about students once they're in: the
  // roster, the retention tracker (enrolled vs unenrolled + reasons),
  // and the money surfaces (Stripe billing + the Step Up For Students
  // confirmation pipeline).
  {
    title: "Enrollment",
    children: [
      { title: "Enrolled", href: "/admin/enrolled" },
      { title: "Retention", href: "/admin/retention" },
      { title: "Billing", href: "/admin/billing" },
      { title: "SUFS", href: "/admin/sufs" },
    ],
  },
  // Operations — school logistics: bus-stop rosters, the school
  // calendar, device inventory, year configuration (tuition, fees,
  // SUFS amounts, billing start date), and the school store.
  {
    title: "Operations",
    children: [
      // The AmeriCorps Members' flex-time bank.
      { title: "AmeriCorps Flex Time", href: "/admin/flex-time" },
      { title: "Bus Stops", href: "/admin/bus-stops" },
      { title: "Calendar", href: "/admin/school-calendar" },
      // The staff master list every staff app reads: roles, app
      // access, crews, headshots, Toddle.
      { title: "Faculty & Staff", href: "/admin/faculty" },
      { title: "Laptops", href: "/admin/laptops" },
      { title: "School Years", href: "/admin/school-years" },
      // Senior Educators' break-week days off.
      { title: "Senior Teacher Days Off", href: "/admin/time-off" },
      { title: "Store", href: "/admin/store" },
    ],
  },
  // Parents — the enrolled-family surfaces staff touch daily: event
  // RSVPs, the volunteer-hours program and the two-way SMS inbox.
  // Unread texts badge on the group label as well as on Messages
  // itself: the group is collapsed by default, so a badge only inside
  // the dropdown would never be seen.
  {
    title: "Parents",
    badge: "messages",
    children: [
      { title: "Events", href: "/admin/events" },
      { title: "Volunteer Hours", href: "/admin/volunteer-hours" },
      // matchExact: without it this leaf also lights up on
      // /admin/messages/recruitment (the Recruitment → Messages page),
      // since active state is a startsWith match.
      {
        title: "Messages",
        href: "/admin/messages",
        badge: "messages",
        matchExact: true,
      },
      // Texts set to go out later (group texts, event reminders).
      { title: "Scheduled texts", href: "/admin/messages/scheduled" },
    ],
  },
];

/**
 * Sticky top-nav for the admin tool. Replaces the previous left sidebar
 * layout. Style mirrors the parent dashboard's `GlobalHeader` so the two
 * surfaces feel like the same product:
 *   - Sticky white bar with bottom border, h-14
 *   - Logo (clickable → /admin) on the far left
 *   - Inline nav links — active link highlighted with a muted pill
 *   - Year picker + Clerk user avatar on the right
 *
 * Click handler on the logo points to `/admin` directly so we don't repeat
 * the dashboard's own redirect dance — admin tool is its own home.
 */
export function AdminTopNav({ admin }: { admin: AdminUser | null }) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  // Menu links carry the WORKING year — on a family record that's the
  // admin's remembered year, not the application's, so the menu never
  // pivots into another year.
  const yearId = useWorkingYearId(pathname, searchParams.get("yearId"));
  // Texts waiting on a reply — badged on Parent Engagement / Messages.
  // Suppressed while ON the Messages page: the admin is already
  // looking at the inbox, so the count is noise there.
  const unreadCount = useUnreadMessageCount();
  const unreadMessages = pathname.startsWith("/admin/messages")
    ? 0
    : unreadCount;
  const badgeCount = (badge?: NavBadge) =>
    badge === "messages" ? unreadMessages : 0;

  const buildHref = React.useCallback(
    // "&" when the base already carries a query (e.g. the Campus
    // Tours item's ?tab=tours) so the yearId doesn't corrupt it.
    (base: string) =>
      yearId
        ? `${base}${base.includes("?") ? "&" : "?"}yearId=${yearId}`
        : base,
    [yearId]
  );
  // Hold off prefetching until the year is known. Every menu link is
  // rendered once before `yearId` resolves and again with it, and
  // Next prefetched both hrefs — the 10/30 HAR showed each admin page
  // open issuing a second, year-less prefetch of every menu target
  // (a dozen function invocations per page that nobody navigates to).
  const prefetch = yearId ? undefined : false;

  return (
    // `fixed` (not `sticky`) — when Radix opens a Select / Dialog,
    // `react-remove-scroll` engages and freezes the body's scroll
    // position. Sticky elements stop sticking the moment their
    // scrolling ancestor loses its scroll context, so a previously-
    // sticky header drops away from the top of the viewport mid-page
    // the moment a Select opens. Fixed positioning is anchored to the
    // viewport directly so it stays put. Layout adds `pt-14` to
    // `<main>` so content doesn't tuck under the fixed header.
    //
    // NOTE: no `--removed-body-scroll-bar-size` compensation here.
    // globals.css forces `html { overflow-y: scroll; scrollbar-gutter:
    // stable }`, so the scrollbar never actually disappears during the
    // scroll lock — but react-remove-scroll still measures a gap and
    // sets the var, so consuming it double-compensated and shifted the
    // whole bar left by the scrollbar width every time a dropdown
    // opened.
    <header className="fixed inset-x-0 top-0 z-50 border-b bg-white">
      {/* Inner container is constrained to the same max-width as the page
          content (`max-w-7xl` on the layout's `<main>`), so the bar's
          contents line up vertically with everything below it instead of
          stretching edge-to-edge. */}
      <div className="mx-auto flex h-14 w-full max-w-7xl items-center gap-3 px-4 lg:px-6">
        {/* Logo → /admin */}
        <Link
          href={buildHref("/admin")}
          prefetch={prefetch}
          className="flex size-9 shrink-0 items-center justify-center overflow-hidden rounded-full border-2 border-gray-200 shadow-sm transition-opacity hover:opacity-80"
          aria-label="Admin home"
        >
          <Image
            src="/logo.svg"
            alt="SailFuture Academy"
            width={36}
            height={36}
            className="size-9 object-cover"
          />
        </Link>

        {/* Nav links — text only, no icons. Scrollable on narrow viewports
            so nothing ever gets clipped without a way to reach it. */}
        <nav className="flex flex-1 items-center gap-0.5 overflow-x-auto">
          {NAV_ITEMS.map((item) => {
            // Shared pill styling — active link: bold + filled pill so
            // the user's current page is unmistakable. Inactive links
            // stay medium-weight so the bar reads as a calm row rather
            // than competing for attention.
            const pill = (active: boolean) =>
              cn(
                "inline-flex items-center whitespace-nowrap rounded-md px-3 py-1.5 text-sm transition-colors",
                active
                  ? "bg-muted text-foreground font-bold"
                  : "font-medium text-muted-foreground hover:bg-muted/50 hover:text-foreground"
              );

            if ("children" in item) {
              // Dropdown group — lights up when ANY child route is
              // the current page.
              const groupActive = item.children.some((c) =>
                c.matchExact ? pathname === c.href : pathname.startsWith(c.href)
              );
              return (
                <DropdownMenu key={item.title}>
                  <DropdownMenuTrigger
                    className={cn(pill(groupActive), "gap-1 outline-none")}
                  >
                    {item.title}
                    <NotificationBadge count={badgeCount(item.badge)} />
                    <ChevronDown className="size-3.5 opacity-60" />
                  </DropdownMenuTrigger>
                  {/* w-auto: the base content width is pinned to the
                      trigger pill, which clipped longer child labels. */}
                  <DropdownMenuContent align="start" className="w-auto">
                    {item.children.map((child) => {
                      const childActive = child.matchExact
                        ? pathname === child.href
                        : pathname.startsWith(child.href);
                      return (
                        <DropdownMenuItem key={child.href} asChild>
                          <Link
                            href={buildHref(child.href)}
                            prefetch={prefetch}
                            className={cn(
                              // nowrap: long titles ("Liability Waiver
                              // Visits") widen the menu instead of
                              // wrapping to two lines.
                              "flex w-full cursor-pointer items-center gap-2 whitespace-nowrap",
                              childActive && "font-semibold"
                            )}
                          >
                            {child.title}
                            <NotificationBadge
                              count={badgeCount(child.badge)}
                              className="ml-auto"
                            />
                          </Link>
                        </DropdownMenuItem>
                      );
                    })}
                  </DropdownMenuContent>
                </DropdownMenu>
              );
            }

            const active = item.matchExact
              ? pathname === item.href
              : pathname.startsWith(item.href);
            return (
              <Link
                key={item.href}
                href={buildHref(item.href)}
                prefetch={prefetch}
                className={pill(active)}
              >
                {item.title}
              </Link>
            );
          })}
        </nav>

        {/* Right: year picker + Clerk avatar. Year picker is compact here so
            it doesn't dominate the bar. */}
        <div className="flex shrink-0 items-center gap-3">
          <div className="w-44">
            <YearSelector />
          </div>
          <UserButton
            afterSignOutUrl="/sign-in"
            appearance={{
              elements: {
                avatarBox: "size-8",
              },
            }}
          />
          {/* Hidden screen-reader hint about who's signed in — keeps the
              admin name accessible without crowding the bar visually. */}
          {admin ? (
            <span className="sr-only">
              Signed in as {admin.name} ({admin.email})
            </span>
          ) : null}
        </div>
      </div>
      {/* Desktop alerts for inbound parent texts. Lives in the nav so
          it's mounted on every admin page; renders nothing. */}
      <SmsNotificationWatcher />
    </header>
  );
}
