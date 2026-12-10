// The GET snapshot and the live SSE lists travel on separate connections.
type Feed = 'alerts' | 'inbox' | 'reminders';
export class NotificationSync {
  private rev = { alerts: 0, inbox: 0, reminders: 0 };
  private handled = new Set<string>();

  begin() {
    return { alerts: ++this.rev.alerts, inbox: ++this.rev.inbox, reminders: ++this.rev.reminders };
  }
  current(ticket: Record<Feed, number>, feed: Feed) { return ticket[feed] === this.rev[feed]; }
  changed(feed: Feed) { this.rev[feed]++; }

  close(ids: string[]) {
    for (const id of ids) if (id) this.handled.add(id);
    // The server owns durable history. Keep a small guard for repeated card updates in this window.
    while (this.handled.size > 256) this.handled.delete(this.handled.values().next().value!);
  }
  open(id?: string) { return !id || !this.handled.has(id); }
}
