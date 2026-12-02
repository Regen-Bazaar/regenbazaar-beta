"use client";

import { useEffect, useState } from "react";
import { ErrorNote } from "../../../components/ErrorNote";
import { ValidatorBar, sharedHeaders, useValidatorMe } from "../../../components/ValidatorBar";
import { EmptyCard, SkeletonRows, dateTime } from "../../../components/verify/parts";

type Row = { id: string; topic: string; text: string; page: string; network: string | null; contact: string | null; createdAt: string };

// Admins read what visitors sent through "Where did you get stuck?". Read only.
export default function FeedbackList() {
  const me = useValidatorMe();
  const [rows, setRows] = useState<Row[]>([]);
  const [status, setStatus] = useState<number | null>(null);
  useEffect(() => {
    fetch("/api/feedback", { headers: sharedHeaders() })
      .then(async (r) => {
        setStatus(r.status);
        setRows(r.ok ? ((await r.json()) as Row[]) : []);
      })
      .catch(() => setStatus(0));
  }, [me.user?.id]);

  return (
    <main className="page-wrap py-8 md:py-12">
      <div className="vf-head">
        <h1>Feedback</h1>
      </div>
      <ValidatorBar me={me} current="feedback" />
      {status === 401 ? null : status === 403 ? (
        <EmptyCard icon="lock" title="For admins">
          Feedback is read by admins.
        </EmptyCard>
      ) : status === 0 ? (
        <ErrorNote text="Could not load the messages. Check the connection." className="mt-4 text-danger" />
      ) : status === null ? (
        <div className="mt-5">
          <SkeletonRows />
        </div>
      ) : rows.length === 0 ? (
        <EmptyCard icon="chat" title="No messages yet">
          Messages from the “Where did you get stuck?” form appear here, newest first.
        </EmptyCard>
      ) : (
        <>
          <p className="mt-4 text-[0.9375rem] text-muted">
            {rows.length} message{rows.length === 1 ? "" : "s"}, newest first. No wallet address is kept with a message.
          </p>
          <ul className="mt-4 flex max-w-[880px] flex-col gap-3">
            {rows.map((r) => (
              <li key={r.id} className="card flex flex-col gap-2 p-4">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-label text-subtle">
                  <span className="mark mark-warn">{r.topic}</span>
                  <span>{dateTime(r.createdAt)}</span>
                  <span className="break-all">
                    {r.page}
                    {r.network ? `, ${r.network}` : ""}
                  </span>
                </div>
                <p className="whitespace-pre-line break-words">{r.text}</p>
                {r.contact && <p className="break-all text-meta text-muted">Answer to: {r.contact}</p>}
              </li>
            ))}
          </ul>
        </>
      )}
    </main>
  );
}
