import { Pause, Play, RotateCcw } from "lucide-react";
import { fmtDuration } from "@/lib/eco/format";
import { useLive } from "@/lib/eco/live";
import { Btn, ProgressBar } from "./ui";

export function ReplayControls({ compact }: { compact?: boolean }) {
  const { status, mode, replayStart, replayPause, replayReset, busy } = useLive();
  const replay = status?.replay;
  const usable = (mode === "live" || mode === "sample") && !!replay?.prepared;
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <Btn variant="primary" size={compact ? "md" : "lg"} disabled={!usable || !!replay?.running || !!replay?.done || busy !== null} onClick={replayStart}>
          <Play /> {replay && replay.row_index > 0 && !replay.done ? "Resume" : "Start"}
        </Btn>
        <Btn size={compact ? "md" : "lg"} disabled={!usable || !replay?.running || busy !== null} onClick={replayPause}>
          <Pause /> Pause
        </Btn>
        <Btn size={compact ? "md" : "lg"} disabled={!usable || busy !== null} onClick={replayReset}>
          <RotateCcw /> Reset
        </Btn>
      </div>
      <div>
        <ProgressBar value={replay?.progress ?? 0} label="Replay progress" />
        <p className="mt-1.5 flex justify-between text-xs text-muted-foreground">
          <span>
            {replay?.prepared
              ? replay.done
                ? "Replay complete"
                : replay.running
                  ? "Replaying at one row per second"
                  : replay.row_index > 0
                    ? "Paused"
                    : "Ready to start"
              : "No replay prepared"}
          </span>
          <span className="tabular-nums">
            {replay?.prepared ? `${fmtDuration(replay.row_index)} of ${fmtDuration(replay.total_rows)}` : "—"}
          </span>
        </p>
      </div>
    </div>
  );
}
