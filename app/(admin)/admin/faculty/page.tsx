"use client";

import { useMemo, useState } from "react";
import useSWR from "swr";
import { Loader2, Plus, RefreshCw, Search, Users } from "lucide-react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { FacultyAddDialog } from "@/components/admin/faculty-add-dialog";
import {
  FacultyDetailSheet,
  staffInitials,
} from "@/components/admin/faculty-detail-sheet";
import { adminFetcher } from "@/lib/admin-fetcher";
import {
  isStaffRole,
  STAFF_ROLE_PLURAL,
  STAFF_ROLES,
} from "@/lib/faculty-apps";
import { APOSTROPHE_VARIANTS } from "@/lib/search-text";
import type { AdminFacultyResponse } from "@/app/api/admin/faculty/route";
import type { FacultyMember } from "@/lib/faculty";

/**
 * Faculty & Staff — the editor for the staff master list, the one
 * roster every staff app reads (professionalism, quiz, crew wall, ID
 * cards, this site's own admin access). Roles, per-app access, crew,
 * contact details and the headshot are set here; the headshot and any
 * name or email change are pushed on to Toddle and Google.
 *
 * Active staff are one table per role, in the order of `STAFF_ROLES`,
 * so the role is the table a person is in rather than a column; rows
 * with no role (or one this app doesn't know) get a last table of
 * their own, and archived staff sit together at the bottom. A row
 * stays lean — a name and three plain values — and everything editable
 * lives in the detail sheet.
 */
export default function AdminFacultyPage() {
  const { data, error, isLoading, mutate } = useSWR<AdminFacultyResponse>(
    "/api/admin/faculty",
    adminFetcher
  );
  const staff = useMemo(() => data?.staff ?? [], [data]);

  const [query, setQuery] = useState("");
  const [detailId, setDetailId] = useState<string | null>(null);
  const [showNew, setShowNew] = useState(false);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase().replace(APOSTROPHE_VARIANTS, "'");
    if (!q) return staff;
    return staff.filter((s) =>
      [
        s.name,
        s.email,
        s.role,
        s.crewName ?? "",
        s.department,
        s.cardName,
      ]
        .join(" ")
        .toLowerCase()
        .replace(APOSTROPHE_VARIANTS, "'")
        .includes(q)
    );
  }, [staff, query]);

  const active = filtered.filter((s) => !s.archived);
  const archived = filtered.filter((s) => s.archived);
  const searching = query.trim().length > 0;

  // Every role gets its table even when it is empty, so a role nobody
  // holds yet is visibly there to be filled. A search only shows the
  // tables it found someone in.
  const groups = [
    ...STAFF_ROLES.map((role) => ({
      key: role as string,
      title: STAFF_ROLE_PLURAL[role],
      staff: active.filter((s) => s.role === role),
      emptyText: `No ${STAFF_ROLE_PLURAL[role]} yet. Open a person and set their role to add them here.`,
    })),
    {
      key: "none",
      title: "No Role",
      staff: active.filter((s) => !isStaffRole(s.role)),
      emptyText: "",
    },
  ].filter((g) => g.staff.length > 0 || (!searching && g.emptyText));

  // The sheet reads the live SWR row, so every save re-renders it with
  // what Xano actually stored rather than a snapshot.
  const detail =
    detailId != null ? staff.find((s) => s.id === detailId) ?? null : null;

  return (
    <div className="p-6 space-y-6 max-w-6xl mx-auto">
      <div>
        <h1 className="text-xl font-semibold tracking-tight">
          Faculty &amp; Staff
        </h1>
        <p className="text-sm text-muted-foreground mt-1">
          The staff list every school app reads. Set each person&rsquo;s role,
          app access, crew and headshot here; photos and name changes carry
          over to Toddle and Gmail.
        </p>
      </div>

      <div className="flex items-center gap-2">
        <div className="relative min-w-0 flex-1">
          <Search className="absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search name, email, role, crew…"
            type="search"
            autoComplete="off"
            className="w-full bg-white pl-8"
          />
        </div>
        <Button
          className="shrink-0"
          disabled={!data}
          onClick={() => setShowNew(true)}
        >
          <Plus className="size-3.5" />
          Add Staff
        </Button>
      </div>

      {!data && error ? (
        <Card className="bg-white">
          <CardContent className="flex flex-col items-center gap-2 py-12 text-center">
            <p className="text-sm font-medium">
              The staff list didn&rsquo;t load
            </p>
            <p className="max-w-md text-sm text-muted-foreground">
              {error instanceof Error ? error.message : "Something went wrong."}
            </p>
            <Button
              variant="outline"
              className="mt-2 bg-white"
              disabled={isLoading}
              onClick={() => void mutate()}
            >
              {isLoading ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                <RefreshCw className="size-3.5" />
              )}
              Try Again
            </Button>
          </CardContent>
        </Card>
      ) : !data ? (
        <div className="flex items-center justify-center py-16">
          <Loader2 className="size-5 animate-spin text-muted-foreground" />
        </div>
      ) : staff.length === 0 ? (
        <Card className="bg-white">
          <CardContent className="flex flex-col items-center gap-2 py-12 text-center">
            <Users className="size-6 text-muted-foreground" />
            <p className="text-sm font-medium">No staff yet</p>
            <p className="text-sm text-muted-foreground">
              Add the first person to start the list.
            </p>
          </CardContent>
        </Card>
      ) : (
        <>
          {filtered.length === 0 ? (
            <Card className="bg-white">
              <CardContent className="py-10 text-center text-sm text-muted-foreground">
                No staff match that search.
              </CardContent>
            </Card>
          ) : null}
          {groups.map((g) => (
            <StaffCard
              key={g.key}
              title={g.title}
              staff={g.staff}
              emptyText={g.emptyText}
              columns="active"
              onRowClick={(s) => setDetailId(s.id)}
            />
          ))}
          {archived.length > 0 ? (
            <StaffCard
              title="Archived"
              staff={archived}
              emptyText=""
              columns="archived"
              onRowClick={(s) => setDetailId(s.id)}
            />
          ) : null}
        </>
      )}

      <FacultyDetailSheet
        member={detail}
        staff={staff}
        crews={data?.crews ?? []}
        meId={data?.meId ?? null}
        onOpenChange={(open) => {
          if (!open) setDetailId(null);
        }}
        onChanged={async (updated) => {
          // The row the write returned goes into the list first: Xano
          // can be slow enough that the reload behind it fails, and
          // without this the sheet would go back to the old values and
          // read as unsaved. The reload then picks up everything else
          // (a crew leader who was replaced, the sort order).
          if (updated) {
            await mutate(
              (current) =>
                current
                  ? {
                      ...current,
                      staff: current.staff.map((s) =>
                        s.id === updated.id ? updated : s
                      ),
                    }
                  : current,
              { revalidate: false }
            );
          }
          await mutate();
        }}
      />

      {showNew ? (
        <FacultyAddDialog
          onDone={async (createdId) => {
            // Hold the dialog's spinner until the new row is in the
            // list, then open it — there is always more to set.
            if (createdId) {
              await mutate();
              setDetailId(createdId);
            }
            setShowNew(false);
          }}
          onOpenExisting={(id) => {
            setShowNew(false);
            setDetailId(id);
          }}
        />
      ) : null}
    </div>
  );
}

/** One group of staff (a role, or the archived) as a table card. A row
 *  is a name plus plain values; clicking it opens the sheet. */
function StaffCard({
  title,
  staff,
  emptyText,
  columns,
  onRowClick,
}: {
  title: string;
  staff: FacultyMember[];
  emptyText: string;
  columns: "active" | "archived";
  onRowClick: (member: FacultyMember) => void;
}) {
  return (
    <Card className="overflow-hidden gap-0 py-0 bg-white">
      <CardHeader className="py-3 !pb-3 border-b">
        <CardTitle className="text-base">
          {title}
          <span className="ml-2 text-sm font-normal text-muted-foreground tabular-nums">
            {staff.length}
          </span>
        </CardTitle>
      </CardHeader>
      <CardContent className="px-0 pb-0">
        {staff.length === 0 ? (
          <p className="px-4 py-4 text-sm text-muted-foreground">
            {emptyText}
          </p>
        ) : (
          /* table-fixed + shared widths keep Name and Email in the same
             place in every card, so the tables read as one list. A role
             table has no Role column: the card is the role. */
          <Table className="table-fixed text-sm">
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead className="w-[30%] pl-4">Name</TableHead>
                <TableHead className="w-[34%]">Email</TableHead>
                {columns === "active" ? (
                  <>
                    <TableHead className="w-[18%]">Crew</TableHead>
                    <TableHead className="w-[18%] pr-4">Toddle</TableHead>
                  </>
                ) : (
                  <TableHead className="w-[36%] pr-4">Role</TableHead>
                )}
              </TableRow>
            </TableHeader>
            <TableBody>
              {staff.map((s) => (
                <TableRow
                  key={s.id}
                  className="cursor-pointer hover:bg-muted/30"
                  onClick={() => onRowClick(s)}
                >
                  <TableCell className="pl-4">
                    <span className="flex min-w-0 items-center gap-2">
                      <StaffAvatar name={s.name} photoUrl={s.photoUrl} />
                      <span className="truncate font-medium">{s.name}</span>
                    </span>
                  </TableCell>
                  <TableCell className="truncate text-muted-foreground">
                    {s.email || "—"}
                  </TableCell>
                  {columns === "active" ? (
                    <>
                      <TableCell>{s.crewName ?? "—"}</TableCell>
                      <TableCell className="pr-4 text-muted-foreground">
                        {s.toddleStaffId ? "Connected" : "—"}
                      </TableCell>
                    </>
                  ) : (
                    <TableCell className="pr-4">{s.role || "—"}</TableCell>
                  )}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}

function StaffAvatar({
  name,
  photoUrl,
}: {
  name: string;
  photoUrl: string | null;
}) {
  return (
    <Avatar size="sm">
      {photoUrl ? <AvatarImage src={photoUrl} alt="" /> : null}
      <AvatarFallback className="text-[9px]">
        {staffInitials(name)}
      </AvatarFallback>
    </Avatar>
  );
}
