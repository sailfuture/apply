"use client";

import { useMemo, useState } from "react";
import useSWR from "swr";
import { toast } from "sonner";
import {
  Send,
  Loader2,
  Ban,
  RotateCw,
  TriangleAlert,
  PhoneForwarded,
} from "lucide-react";
import { CallMarker } from "@/components/admin/call-marker";
import { MessageMedia } from "@/components/admin/message-media";
import { describeSmsError, isFailedStatus } from "@/lib/sms/errors";
import { isMediaOnlyBody, smsMedia } from "@/lib/sms/media";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { formatUSPhone, toE164 } from "@/lib/phone";
import { Textarea } from "@/components/ui/textarea";
import { Bubble, BubbleContent } from "@/components/ui/bubble";
import { Marker, MarkerContent, MarkerIcon } from "@/components/ui/marker";
import {
  Message,
  MessageContent,
  MessageFooter,
  MessageHeader,
} from "@/components/ui/message";
import {
  MessageScroller,
  MessageScrollerButton,
  MessageScrollerContent,
  MessageScrollerItem,
  MessageScrollerProvider,
  MessageScrollerViewport,
} from "@/components/ui/message-scroller";
import { cn } from "@/lib/utils";
import type { XanoCall, XanoSmsMessage } from "@/lib/xano";

/** Recipient summary the messages API returns alongside the thread —
 *  kept in sync with `FamilyRecipient` in `lib/sms/send.ts`. */
export interface MessageRecipient {
  parentId: number | null;
  name: string;
  phone: string;
  e164: string | null;
  optedOut: boolean;
}

/** Another parent on the family with a textable number — kept in sync
 *  with `AltFamilyRecipient` in `lib/sms/contacts.ts`. */
export interface AltMessageRecipient extends MessageRecipient {
  relationship: string;
}

/** A student on the family with their own number — kept in sync with
 *  `FamilyStudentPhone` in `lib/sms/contacts.ts`. */
export interface StudentPhone {
  studentId: number;
  name: string;
  phone: string;
  e164: string;
}

export interface MessagesResponse {
  messages: XanoSmsMessage[];
  recipient: MessageRecipient | null;
  /** Family threads: students with their own number. A text to or
   *  from one of these numbers is the student's, not a parent's. */
  studentPhones?: StudentPhone[];
  /** Family threads: the other parents a failed text can be resent
   *  to. Empty for every other contact type. */
  altRecipients?: AltMessageRecipient[];
  /** This contact's phone calls on the Main Line (mirrored from Quo),
   *  oldest first — rendered in the thread between the texts. Absent
   *  on responses from before calls joined the thread. */
  calls?: XanoCall[];
  /** Deep link to this contact's conversation in the Quo web app —
   *  null until something on the thread came through Quo. */
  quoConversationUrl?: string | null;
  /** When staff closed this thread (unix ms), 0 when never. */
  closedAt?: number;
  /** True while the close stamp is newer than everything on the
   *  thread — the inbox lists hide it. A new text or call clears it. */
  closed?: boolean;
}

/** Close (hide from the inbox lists until the contact writes again)
 *  or reopen one thread. Shared by every surface with a Close button;
 *  callers refetch afterwards — the state is one settings row for all
 *  staff, not something to patch locally. Throws with the server's
 *  message on failure. */
export async function requestConversationClosed(
  type: ThreadContactType,
  id: number,
  closed: boolean
): Promise<void> {
  const res = await fetch("/api/admin/messages", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ contactType: type, contactId: id, closed }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => null);
    throw new Error(err?.error ?? `Request failed (${res.status})`);
  }
}

export const messagesFetcher = async (
  url: string
): Promise<MessagesResponse> => {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Failed to load messages (${res.status})`);
  return res.json();
};

export type ThreadContactType =
  | "family"
  | "inquiry"
  | "camp"
  | "visit"
  | "tasco"
  /** A bare phone number with no record — the id IS the 10-digit
   *  number (see `adhocIdFromPhone` in lib/sms/contacts.ts). */
  | "adhoc";

export function contactMessagesKey(
  type: ThreadContactType,
  id: number
): string {
  return `/api/admin/messages?contactType=${type}&contactId=${id}`;
}

/** Legacy key helper — family threads only. Delegates to
 *  `contactMessagesKey` so older callers (the family-record drawer)
 *  share the same SWR cache entry as the generic path. */
export function messagesKey(familyId: number): string {
  return contactMessagesKey("family", familyId);
}

/**
 * The two-way SMS thread + composer for one contact — a family, an
 * inquiry, or a summer-camp parent — with their Main Line phone calls
 * (from Quo) interleaved by time as compact markers. Self-fetches via
 * SWR (keyed on the contact) and fills its parent's height — so it
 * drops into both the per-family drawer (`FamilyMessagesSheet`) and
 * the global inbox's right pane. The parent supplies a height-constrained flex container;
 * this renders `[scrollable thread][pinned composer]`.
 *
 * Pass either `contact` (any type) or the legacy `familyId` prop.
 */
export function FamilyMessageThread({
  familyId,
  contact,
  defaultStudentId,
  defaultYearId,
  onSent,
  className,
}: {
  /** Legacy family-thread prop — equivalent to
   *  `contact: { type: "family", id: familyId }`. */
  familyId?: number;
  /** Generic contact — takes precedence over `familyId`. */
  contact?: { type: ThreadContactType; id: number };
  defaultStudentId?: number | null;
  defaultYearId?: number | null;
  /** Fired after a successful send — lets a host (e.g. the inbox)
   *  refresh its conversation list. The shared SWR cache already
   *  refreshes the thread itself. */
  onSent?: () => void;
  /** The host supplies the height sizing (typically `flex-1 min-h-0`)
   *  since this renders inside different flex containers. */
  className?: string;
}) {
  const contactType = contact?.type ?? "family";
  const contactId = contact?.id ?? familyId ?? 0;

  // Poll while mounted — inbound replies arrive via the Twilio webhook
  // writing to Xano, so without a refresh interval an open thread would
  // never show them (the inbox's conversation list polls separately and
  // would flag a reply the open thread can't display). Focus
  // revalidation stays on (SWR default) so alt-tabbing back is instant.
  const { data, isLoading, mutate } = useSWR<MessagesResponse>(
    contactId ? contactMessagesKey(contactType, contactId) : null,
    messagesFetcher,
    { refreshInterval: 15_000 }
  );

  const messages = useMemo(() => data?.messages ?? [], [data]);
  const calls = useMemo(() => data?.calls ?? [], [data]);
  const quoConversationUrl = data?.quoConversationUrl ?? null;
  const recipient = data?.recipient ?? null;
  const altRecipients = useMemo(() => data?.altRecipients ?? [], [data]);
  const studentPhones = useMemo(() => data?.studentPhones ?? [], [data]);

  const [body, setBody] = useState("");
  const [sending, setSending] = useState(false);
  const [optingIn, setOptingIn] = useState(false);
  // Body of the message currently being retried — keyed on the text
  // rather than the row id so the spinner lands on the right bubble
  // without threading ids through the row component.
  const [retryingBody, setRetryingBody] = useState<string | null>(null);

  /** Re-send a failed message's text — to the account holder, or to
   *  another parent on the family when `parentId` is given. */
  async function retrySend(text: string, parentId?: number | null) {
    if (retryingBody) return;
    setRetryingBody(text);
    try {
      const res = await fetch("/api/admin/messages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contactType,
          contactId,
          body: text,
          studentId: defaultStudentId ?? null,
          yearId: defaultYearId ?? null,
          ...(parentId != null ? { parentId } : {}),
        }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => null);
        throw new Error(err?.error ?? `Resend failed (${res.status})`);
      }
      const sent = await res.json().catch(() => null);
      await mutate();
      onSent?.();
      const to =
        parentId != null
          ? altRecipients.find((r) => r.parentId === parentId)?.name
          : null;
      if (sent?.warning) toast.warning(sent.warning);
      else toast.success(to ? `Text resent to ${to}.` : "Text resent.");
    } catch (err) {
      console.error("Failed to resend text:", err);
      toast.error(
        err instanceof Error ? err.message : "Couldn't resend the text."
      );
    } finally {
      setRetryingBody(null);
    }
  }

  const canSend = Boolean(recipient?.e164) && !recipient?.optedOut;

  // Manual opt-in — clears the parent row's `sms_opted_out_at` so the
  // app allows sends again. Family threads only (the flag lives on the
  // parent record; lead contacts gate on their own form-consent flags).
  async function optBackIn() {
    if (optingIn || contactType !== "family") return;
    setOptingIn(true);
    try {
      const res = await fetch("/api/admin/messages", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contactType,
          contactId,
          optedOut: false,
        }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => null);
        throw new Error(err?.error ?? `Opt-in failed (${res.status})`);
      }
      await mutate();
      toast.success(
        "Opted back in. If they texted STOP, their carrier still blocks texts until they reply START."
      );
    } catch (err) {
      console.error("Failed to opt contact back in:", err);
      toast.error(
        err instanceof Error ? err.message : "Couldn't opt them back in."
      );
    } finally {
      setOptingIn(false);
    }
  }
  const segments = body.length === 0 ? 0 : Math.ceil(body.length / 160);

  async function send() {
    const text = body.trim();
    if (!text || sending || !canSend) return;
    setSending(true);
    // Optimistic append — the bubble shows the instant Send is clicked
    // (status "Sending…"), then revalidation swaps in the real logged
    // row. Negative id so it can never collide with a Xano row id.
    const optimistic: XanoSmsMessage = {
      id: -Date.now(),
      created_at: Date.now(),
      registration_families_id: contactType === "family" ? contactId : null,
      direction: "outbound",
      to_number: recipient?.e164 ?? "",
      from_number: "",
      body: text,
      status: "sending",
      template: "manual",
    };
    await mutate(
      (curr) =>
        curr
          ? { ...curr, messages: [...curr.messages, optimistic] }
          : curr,
      { revalidate: false }
    );
    setBody("");
    try {
      const res = await fetch("/api/admin/messages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contactType,
          contactId,
          body: text,
          studentId: defaultStudentId ?? null,
          yearId: defaultYearId ?? null,
        }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => null);
        throw new Error(err?.error ?? `Send failed (${res.status})`);
      }
      const sent = await res.json().catch(() => null);
      await mutate();
      onSent?.();
      if (sent?.warning) {
        toast.warning(sent.warning);
      } else {
        toast.success("Text sent.");
      }
    } catch (err) {
      console.error("Failed to send text:", err);
      toast.error(err instanceof Error ? err.message : "Couldn't send text.");
      // Revalidate to drop the optimistic bubble, and give the admin
      // their draft back so the failed text isn't lost.
      await mutate();
      setBody(text);
    } finally {
      setSending(false);
    }
  }

  /** The other parent on the far end of a text, when it isn't the
   *  account holder: an outbound text names them in its footer (and
   *  its Retry goes back to that number), a reply is headed with their
   *  name. */
  function altFor(m: XanoSmsMessage): AltMessageRecipient | null {
    if (!altRecipients.length) return null;
    const phone = toE164(
      m.direction === "outbound" ? m.to_number : m.from_number
    );
    if (!phone || phone === recipient?.e164) return null;
    return altRecipients.find((r) => r.e164 === phone) ?? null;
  }

  /** The student on the far end of a text — an outbound group text
   *  carries the student id, a reply matches on the student's number.
   *  A parent's number always wins (a shared phone is the parent's). */
  function studentFor(m: XanoSmsMessage): StudentPhone | null {
    if (!studentPhones.length) return null;
    const outbound = m.direction === "outbound";
    const phone = toE164(outbound ? m.to_number : m.from_number);
    if (!phone || phone === recipient?.e164) return null;
    if (altRecipients.some((r) => r.e164 === phone)) return null;
    return studentPhones.find((st) => st.e164 === phone) ?? null;
  }

  const items = useMemo(
    () => buildThreadItems(messages, calls),
    [messages, calls]
  );

  return (
    <div className={cn("flex min-h-0 flex-col", className)}>
      <div className="min-h-0 flex-1">
        {isLoading ? (
          <div className="flex h-full flex-col items-center justify-center gap-2">
            <Loader2 className="size-5 animate-spin text-muted-foreground" />
            <p className="text-xs text-muted-foreground">
              Loading message history…
            </p>
          </div>
        ) : messages.length === 0 && calls.length === 0 ? (
          <div className="flex h-full items-center justify-center px-8 text-center">
            <p className="text-sm text-muted-foreground">
              No texts or calls yet. Send the first message below —
              it&rsquo;ll appear here as a thread.
            </p>
          </div>
        ) : (
          <MessageScrollerProvider autoScroll defaultScrollPosition="end">
            <MessageScroller>
              <MessageScrollerViewport>
                <MessageScrollerContent className="px-4 py-4">
                  {items.map((item) =>
                    item.type === "separator" ? (
                      <MessageScrollerItem key={item.id} messageId={item.id}>
                        <Marker variant="separator">
                          <MarkerContent>{item.label}</MarkerContent>
                        </Marker>
                      </MessageScrollerItem>
                    ) : item.type === "call" ? (
                      <MessageScrollerItem key={item.id} messageId={item.id}>
                        <CallMarker
                          call={item.call}
                          threadQuoUrl={quoConversationUrl}
                        />
                      </MessageScrollerItem>
                    ) : (
                      <MessageScrollerItem
                        key={item.id}
                        messageId={item.id}
                        scrollAnchor={item.msg.direction === "outbound"}
                      >
                        <MessageRow
                          msg={item.msg}
                          showHeader={item.showHeader}
                          recipientName={recipient?.name}
                          primary={recipient}
                          sentToAlt={altFor(item.msg)}
                          student={studentFor(item.msg)}
                          altRecipients={altRecipients}
                          onRetry={(text, parentId) =>
                            void retrySend(text, parentId)
                          }
                          retrying={retryingBody === item.msg.body}
                        />
                      </MessageScrollerItem>
                    )
                  )}
                </MessageScrollerContent>
              </MessageScrollerViewport>
              <MessageScrollerButton />
            </MessageScroller>
          </MessageScrollerProvider>
        )}
      </div>

      <div className="space-y-2 border-t bg-muted/20 px-4 py-3">
        {recipient?.optedOut ? (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Marker className="text-amber-600">
              <MarkerIcon>
                <Ban />
              </MarkerIcon>
              <MarkerContent>
                This contact opted out of text messages.
                {contactType === "family"
                  ? " If they texted STOP, they must reply START before texts go through — opting in here only clears our flag."
                  : " You can't message them until they opt back in."}
              </MarkerContent>
            </Marker>
            {contactType === "family" ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="shrink-0 bg-white"
                disabled={optingIn}
                onClick={() => void optBackIn()}
              >
                {optingIn ? (
                  <Loader2 className="size-3.5 mr-1.5 animate-spin" />
                ) : null}
                Opt back in
              </Button>
            ) : null}
          </div>
        ) : !recipient?.e164 ? (
          <Marker className="text-muted-foreground">
            <MarkerContent>
              No valid mobile number on file for this contact.
            </MarkerContent>
          </Marker>
        ) : null}
        <Textarea
          value={body}
          onChange={(e) => setBody(e.target.value)}
          onKeyDown={(e) => {
            // Shift+Enter (and Cmd/Ctrl+Enter) sends; a bare Enter
            // keeps inserting a newline so multi-line texts stay easy
            // to compose.
            if (
              e.key === "Enter" &&
              (e.shiftKey || e.metaKey || e.ctrlKey)
            ) {
              e.preventDefault();
              void send();
            }
          }}
          rows={3}
          disabled={!canSend || sending}
          placeholder={
            canSend
              ? `Text ${recipient?.name || "this contact"}…`
              : "Messaging unavailable"
          }
        />
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] text-muted-foreground tabular-nums">
            {body.length} chars
            {segments > 0
              ? ` · ${segments} segment${segments === 1 ? "" : "s"}`
              : ""}
          </span>
          <Button
            size="sm"
            onClick={() => void send()}
            disabled={!canSend || sending || !body.trim()}
          >
            {sending ? (
              <>
                <Loader2 className="size-3.5 animate-spin mr-1.5" />
                Sending
              </>
            ) : (
              <>
                <Send className="size-3.5 mr-1.5" />
                Send
              </>
            )}
          </Button>
        </div>
      </div>
    </div>
  );
}

const RESEND_LINK_CLASS =
  "inline-flex items-center gap-1 font-medium underline underline-offset-2 hover:text-destructive/80 disabled:opacity-60";

/** Human status label for the message footer. */
const STATUS_LABEL: Record<string, string> = {
  sending: "Sending…",
  queued: "Queued",
  // Twilio's own wording for "we took the request" — meaningless to
  // an admin, and it was leaking through raw as "accepted".
  accepted: "Sent",
  scheduled: "Scheduled",
  sent: "Sent",
  delivered: "Delivered",
  undelivered: "Undelivered",
  failed: "Failed",
  received: "Received",
};

/**
 * Outbound bubble variant: red for a failed/undelivered send, a subtle
 * primary tint for automated trigger texts AND group blasts (so both
 * read distinctly from a staff-typed 1:1 reply), and the strong
 * primary only for manual messages. Inbound always renders
 * `secondary`.
 */
function outboundVariant(
  m: XanoSmsMessage
): "default" | "tinted" | "destructive" {
  if (m.status === "failed" || m.status === "undelivered") return "destructive";
  if (m.template && m.template !== "manual") {
    return "tinted";
  }
  return "default";
}

function MessageRow({
  msg,
  showHeader = true,
  recipientName,
  primary = null,
  sentToAlt = null,
  altRecipients = [],
  student = null,
  onRetry,
  retrying,
}: {
  msg: XanoSmsMessage;
  /** False when the previous bubble names the same sender — the run
   *  shows the name once. */
  showHeader?: boolean;
  recipientName?: string;
  /** The account holder — a resend target when this text failed on
   *  another parent's phone. */
  primary?: MessageRecipient | null;
  /** Set when this text went to (or a reply came from) another parent
   *  on the family rather than the account holder. */
  sentToAlt?: AltMessageRecipient | null;
  /** The family's other parents — the "Send to another number" picker
   *  on a failed text. */
  altRecipients?: AltMessageRecipient[];
  /** Set when this text went to (or a reply came from) a student's own
   *  phone. Such a text has no Retry: the resend paths go to parents. */
  student?: StudentPhone | null;
  /** Re-send this message's text: no `parentId` = the account holder,
   *  a `parentId` = that parent on the family. */
  onRetry?: (body: string, parentId?: number | null) => void;
  retrying?: boolean;
}) {
  const outbound = msg.direction === "outbound";
  const align = outbound ? "end" : "start";
  const isGroup = Boolean(msg.template?.startsWith("group"));
  const automated = Boolean(
    msg.template && msg.template !== "manual" && !isGroup
  );
  const sender = outbound
    ? msg.author_name || (automated ? "SailFuture (automated)" : "SailFuture")
    : student
      ? `${student.name || "Student"} (student)`
      : sentToAlt?.name || recipientName || "Family";
  const statusText = outbound ? (STATUS_LABEL[msg.status] ?? msg.status) : null;
  const failed = outbound && isFailedStatus(msg.status);
  const error = failed ? describeSmsError(msg.error_code) : null;
  const canRetry = error?.retryable !== false;
  // Every other number on the family — the account holder too, when
  // this text failed on someone else's phone.
  const resendTargets = failed
    ? [
        ...(sentToAlt && primary?.e164
          ? [
              {
                key: "primary",
                parentId: null,
                name: primary.name || "Account holder",
                relationship: "Account holder",
                phone: primary.phone,
                optedOut: primary.optedOut,
              },
            ]
          : []),
        ...altRecipients
          .filter((r) => r.parentId !== sentToAlt?.parentId)
          .map((r) => ({
            key: String(r.parentId),
            parentId: r.parentId,
            name: r.name || "Parent",
            relationship: r.relationship,
            phone: r.phone,
            optedOut: r.optedOut,
          })),
      ]
    : [];
  // A bare photo was logged with a placeholder body; the photo itself
  // says it better, so the words bubble is skipped when it's just that.
  const hasMedia = smsMedia(msg).length > 0;
  const showBubble = !(hasMedia && isMediaOnlyBody(msg.body));

  return (
    <Message align={align}>
      <MessageContent>
        {showHeader ? (
          <MessageHeader>
            {sender}
            {isGroup ? " · Group text" : ""}
          </MessageHeader>
        ) : null}
        {showBubble ? (
          <Bubble variant={outbound ? outboundVariant(msg) : "secondary"}>
            <BubbleContent className="whitespace-pre-wrap">
              {msg.body}
            </BubbleContent>
          </Bubble>
        ) : null}
        <MessageMedia message={msg} align={align} />
        <MessageFooter title={new Date(msg.created_at).toLocaleString()}>
          {statusText ? <span>{statusText}&nbsp;·&nbsp;</span> : null}
          {outbound && student ? (
            <span>
              To {student.name || "the student"} (student)&nbsp;·&nbsp;
            </span>
          ) : null}
          {outbound && sentToAlt ? (
            <span>
              To {sentToAlt.name || "another parent"}&nbsp;·&nbsp;
            </span>
          ) : null}
          <span>{timeLabel(msg.created_at)}</span>
        </MessageFooter>
        {/* A failed send gets its own red block rather than a footer
            aside — the reason is a sentence, and the retry has to be
            reachable. */}
        {failed ? (
          <div
            role="alert"
            className="mt-1 max-w-[85%] rounded-md border border-destructive/30 bg-destructive/5 px-2.5 py-2 text-xs text-destructive"
          >
            <p className="flex items-start gap-1.5">
              <TriangleAlert className="mt-px size-3.5 shrink-0" />
              <span>
                <span className="font-medium">Not delivered.</span>{" "}
                {error?.message ?? "The carrier rejected it."}
              </span>
            </p>
            {onRetry && !student && (canRetry || resendTargets.length > 0) ? (
              <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1">
                {/* Retry sends the same words again, to the same number,
                    from whichever number Apply texts from now
                    (Follow-ups → Phone system). */}
                {canRetry ? (
                  <button
                    type="button"
                    disabled={retrying}
                    onClick={() => onRetry(msg.body, sentToAlt?.parentId)}
                    className={RESEND_LINK_CLASS}
                  >
                    {retrying ? (
                      <Loader2 className="size-3 animate-spin" />
                    ) : (
                      <RotateCw className="size-3" />
                    )}
                    {retrying ? "Resending…" : "Retry"}
                  </button>
                ) : null}
                {resendTargets.length > 0 ? (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <button
                        type="button"
                        disabled={retrying}
                        className={RESEND_LINK_CLASS}
                      >
                        <PhoneForwarded className="size-3" />
                        Send to another number
                      </button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="min-w-64">
                      <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
                        Send this text to
                      </DropdownMenuLabel>
                      {resendTargets.map((t) => (
                        <DropdownMenuItem
                          key={t.key}
                          disabled={t.optedOut}
                          onSelect={() => onRetry(msg.body, t.parentId)}
                          className="flex-col items-start gap-0"
                        >
                          <span className="font-medium">
                            {t.name}
                            {t.relationship ? ` · ${t.relationship}` : ""}
                          </span>
                          <span className="text-xs text-muted-foreground">
                            {formatUSPhone(t.phone)}
                            {t.optedOut ? " · Opted out of texts" : ""}
                          </span>
                        </DropdownMenuItem>
                      ))}
                    </DropdownMenuContent>
                  </DropdownMenu>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}
      </MessageContent>
    </Message>
  );
}

type ThreadItem =
  | { type: "separator"; id: string; label: string }
  | { type: "call"; id: string; call: XanoCall }
  | {
      type: "message";
      id: string;
      msg: XanoSmsMessage;
      /** False when the previous bubble has the same sender header —
       *  chat-style grouping shows the name once per run. */
      showHeader: boolean;
    };

/** What MessageRow's header would say for this message — used to
 *  collapse consecutive same-sender bubbles into one named run. */
function senderSignature(m: XanoSmsMessage): string {
  const isGroup = Boolean(m.template?.startsWith("group"));
  return [
    m.direction,
    // Replies from two parents on one family are separate runs.
    m.direction === "inbound" ? (toE164(m.from_number) ?? "") : "",
    m.author_name ?? "",
    m.template && m.template !== "manual" ? "auto" : "",
    isGroup ? "group" : "",
  ].join("|");
}

/** Flatten texts and calls into one time-ordered list of render
 *  items, inserting a day separator whenever the calendar day changes.
 *  A call sits between the bubbles as a marker and restarts the
 *  sender run, so the next text after it names its sender again. */
function buildThreadItems(
  messages: XanoSmsMessage[],
  calls: XanoCall[]
): ThreadItem[] {
  const entries: Array<
    | { at: number; kind: "message"; msg: XanoSmsMessage }
    | { at: number; kind: "call"; call: XanoCall }
  > = [
    ...messages.map((msg) => ({
      at: msg.created_at,
      kind: "message" as const,
      msg,
    })),
    ...calls.map((call) => ({
      at: call.started_at || call.created_at,
      kind: "call" as const,
      call,
    })),
  ].sort((a, b) => a.at - b.at);

  const out: ThreadItem[] = [];
  let lastDay = "";
  let prevSig: string | null = null;
  for (const e of entries) {
    const key = dayKey(e.at);
    if (key !== lastDay) {
      out.push({
        type: "separator",
        id: `sep-${key}`,
        label: dayLabel(e.at),
      });
      lastDay = key;
      prevSig = null; // a day break restarts sender runs
    }
    if (e.kind === "call") {
      out.push({ type: "call", id: `call-${e.call.id}`, call: e.call });
      prevSig = null;
      continue;
    }
    const sig = senderSignature(e.msg);
    out.push({
      type: "message",
      id: `msg-${e.msg.id}`,
      msg: e.msg,
      showHeader: sig !== prevSig,
    });
    prevSig = sig;
  }
  return out;
}

function dayKey(ts: number): string {
  const d = new Date(ts);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

function dayLabel(ts: number): string {
  const d = new Date(ts);
  const now = new Date();
  const startOf = (x: Date) =>
    new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diffDays = Math.round((startOf(now) - startOf(d)) / 86_400_000);
  if (diffDays === 0) return "Today";
  if (diffDays === 1) return "Yesterday";
  return d.toLocaleDateString([], {
    month: "short",
    day: "numeric",
    year: d.getFullYear() === now.getFullYear() ? undefined : "numeric",
  });
}

function timeLabel(ts: number): string {
  return new Date(ts).toLocaleTimeString([], {
    hour: "numeric",
    minute: "2-digit",
  });
}
