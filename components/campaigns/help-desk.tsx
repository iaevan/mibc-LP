"use client";

import { useCallback, useState } from "react";
import { HelpDesk } from "@/components/ticketing/help-desk";
import { ApiError as DeskError, type Requester, type SupportSummary } from "@/components/ticketing/api";
import ticketStyles from "@/components/ticketing/ticketing.module.css";
import styles from "./campaigns.module.css";
import { SIGNED_OUT, type Me } from "./api";

// The website help bubble's chats and preset questions, for main admins and
// helpers. The main site checks the campaign sign in, then serves these from
// its own database under /api/campaigns/support.
const request: Requester = async <T,>(path: string, init: { method?: string; body?: unknown } = {}) => {
  let response: Response;
  try {
    response = await fetch(`/api/campaigns/${path}`, {
      method: init.method ?? "GET",
      credentials: "same-origin",
      cache: "no-store",
      headers: init.body === undefined ? undefined : { "content-type": "application/json" },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });
  } catch {
    throw new DeskError("No connection. Check your internet and try again.", 0);
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new DeskError(data.error || "Something went wrong. Try again.", response.status);
  return data as T;
};

export function AdminHelpDesk({ me }: { me: Me }) {
  const [summary, setSummary] = useState<SupportSummary | null>(null);
  const signedOut = useCallback(() => window.dispatchEvent(new Event(SIGNED_OUT)), []);
  return (
    <section>
      <p className={styles.helpDeskIntro}>
        Chat with visitors who asked for help in the website bubble, and choose the questions the bubble offers.
        {summary && summary.waiting > 0 ? ` ${summary.waiting} waiting for a reply.` : ""}
      </p>
      <div className={ticketStyles.embed} data-isolate="">
        <HelpDesk active username={me.name} request={request} onUnauthorized={signedOut} onSummary={setSummary} />
      </div>
    </section>
  );
}
