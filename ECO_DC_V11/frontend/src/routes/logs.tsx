import { createFileRoute } from "@tanstack/react-router";
import { Download } from "lucide-react";
import { useState } from "react";
import { Btn, Empty, PageHeader, Panel, Segmented } from "@/components/eco/ui";
import { api } from "@/lib/eco/api";
import { downloadText, toCsv } from "@/lib/eco/format";
import { pageHead } from "@/lib/eco/head";
import { useLive } from "@/lib/eco/live";
import type { EventRecord } from "@/lib/eco/types";
import { cn } from "@/lib/utils";
import { toast } from "sonner";

export const Route = createFileRoute("/logs")({
  head: () => pageHead("Alerts and logs", "Event log: connection, dataset, prediction, cooling-tier, arming and safety events with filters and CSV export."),
  component: Logs,
});

type Filter = "all" | "info" | "warning" | "critical" | "hardware" | "prediction" | "dataset";

const FILTERS: { value: Filter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "info", label: "Information" },
  { value: "warning", label: "Warning" },
  { value: "critical", label: "Critical" },
  { value: "hardware", label: "Hardware" },
  { value: "prediction", label: "Prediction" },
  { value: "dataset", label: "Dataset" },
];

function matches(event: EventRecord, filter: Filter): boolean {
  if (filter === "all") return true;
  if (filter === "info" || filter === "warning" || filter === "critical") return event.severity === filter;
  if (filter === "hardware") return ["hardware", "safety", "cooling"].includes(event.category);
  return event.category === filter;
}

const SEVERITY_CLASS: Record<string, string> = { info: "text-live", warning: "text-warning", critical: "text-destructive" };

function Logs() {
  const { events, mode } = useLive();
  const [filter, setFilter] = useState<Filter>("all");
  const shown = events.filter((e) => matches(e, filter)).slice().reverse();
  const counts = { warning: events.filter((e) => e.severity === "warning").length, critical: events.filter((e) => e.severity === "critical").length };

  const exportCsv = async () => {
    const columns = ["id", "timestamp", "category", "severity", "description", "source", "status"];
    if (mode === "live" && filter === "all") {
      try {
        downloadText("eco-dc-events.csv", await api<string>("/api/logs/export"));
        return;
      } catch {
        toast.error("The backend export failed; exporting the events shown here instead.");
      }
    }
    downloadText(`eco-dc-events-${filter}.csv`, toCsv(shown.slice().reverse(), columns));
  };

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Alerts and logs" lead="Everything the system did and every fault it saw. The log keeps the most recent 2,000 events in memory and discards older ones."
        actions={<Btn disabled={!shown.length} onClick={() => void exportCsv()}><Download /> Export CSV</Btn>} />
      <Panel
        title={`${shown.length.toLocaleString("en-US")} events`}
        hint={`${counts.critical} critical · ${counts.warning} warnings · ${events.length} stored`}
        action={<Segmented label="Filter events" value={filter} onChange={setFilter} options={FILTERS} />}
      >
        {shown.length ? (
          <div className="well max-h-[640px] overflow-auto">
            <table className="w-full min-w-[860px] text-left text-xs">
              <thead className="sticky top-0 bg-well text-muted-foreground">
                <tr>
                  <th className="px-4 py-2.5 font-medium">Timestamp</th>
                  <th className="px-4 py-2.5 font-medium">Category</th>
                  <th className="px-4 py-2.5 font-medium">Severity</th>
                  <th className="px-4 py-2.5 font-medium">Description</th>
                  <th className="px-4 py-2.5 font-medium">Source</th>
                  <th className="px-4 py-2.5 font-medium">Status</th>
                </tr>
              </thead>
              <tbody>
                {shown.slice(0, 500).map((e) => (
                  <tr key={e.id} className="border-t border-border align-top">
                    <td className="whitespace-nowrap px-4 py-2 tabular-nums text-muted-foreground">{new Date(e.timestamp).toLocaleString([], { hour12: false })}</td>
                    <td className="px-4 py-2 capitalize">{e.category}</td>
                    <td className={cn("px-4 py-2 font-semibold capitalize", SEVERITY_CLASS[e.severity])}>{e.severity}</td>
                    <td className="px-4 py-2 leading-relaxed text-foreground/90">{e.description}</td>
                    <td className="whitespace-nowrap px-4 py-2 text-muted-foreground">{e.source}</td>
                    <td className={cn("px-4 py-2 capitalize", e.status === "active" ? "text-warning" : e.status === "resolved" ? "text-success" : "text-muted-foreground")}>{e.status}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty title={events.length ? "No events match this filter" : "No events recorded"}>
            {events.length ? "Choose another filter to see the rest of the log." : mode === "offline" ? "The backend is not reachable, so there is no log to show." : "Events appear as soon as the system does something."}
          </Empty>
        )}
        {shown.length > 500 ? <p className="mt-3 text-xs text-muted-foreground">Showing the newest 500. Export CSV to get all {shown.length}.</p> : null}
      </Panel>
    </div>
  );
}
