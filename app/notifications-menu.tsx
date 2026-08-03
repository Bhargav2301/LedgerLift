"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { relativeTimestamp } from "./time";

type NotificationRow = {
  id: string;
  title: string;
  message: string;
  actionUrl: string;
  readAt: string | null;
  createdAt: string;
};

export default function NotificationsMenu() {
  const [items, setItems] = useState<NotificationRow[]>([]);
  const [open, setOpen] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const unread = items.filter((item) => !item.readAt).length;

  async function refresh() {
    try {
      const response = await fetch("/api/notifications", { cache: "no-store" });
      const payload = await response.json();
      if (response.ok) setItems(payload.notifications || []);
    } finally {
      setLoaded(true);
    }
  }

  useEffect(() => {
    void refresh();
    const interval = window.setInterval(refresh, 60_000);
    const onFocus = () => void refresh();
    window.addEventListener("focus", onFocus);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener("focus", onFocus);
    };
  }, []);

  useEffect(() => {
    const close = (event: MouseEvent) => {
      if (root.current && !root.current.contains(event.target as Node)) setOpen(false);
    };
    window.addEventListener("mousedown", close);
    return () => window.removeEventListener("mousedown", close);
  }, []);

  async function toggle() {
    const next = !open;
    setOpen(next);
    if (next && unread) {
      const now = new Date().toISOString();
      setItems((current) => current.map((item) => ({ ...item, readAt: item.readAt || now })));
      await fetch("/api/notifications", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ all: true }),
      }).catch(() => undefined);
    }
  }

  return (
    <div className="notifications-menu" ref={root}>
      <button
        className="notification-bell"
        type="button"
        aria-label={`Notifications${unread ? `, ${unread} unread` : ""}`}
        aria-expanded={open}
        onClick={toggle}
      >
        <span className="bell-glyph" aria-hidden="true" />
        {unread ? <b>{unread > 9 ? "9+" : unread}</b> : null}
      </button>
      {open ? (
        <section className="notification-popover" aria-label="Notifications">
          <header>
            <strong>Notifications</strong>
            <span>{items.length} recent</span>
          </header>
          <div>
            {items.map((item) => (
              <Link
                className={item.readAt ? "" : "unread"}
                href={item.actionUrl || "/"}
                key={item.id}
                onClick={() => setOpen(false)}
              >
                <strong>{item.title}</strong>
                <span>{item.message}</span>
                <small>{relativeTimestamp(item.createdAt, "")}</small>
              </Link>
            ))}
            {loaded && !items.length ? (
              <p>No notifications yet. Resolved conversion complaints will appear here.</p>
            ) : null}
            {!loaded ? <p>Loading notifications…</p> : null}
          </div>
        </section>
      ) : null}
    </div>
  );
}
