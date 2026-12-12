import { ChevronRight, Cpu, Database, FileSpreadsheet, Fan, Gauge, Layers, Thermometer, Timer } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export interface FlowStep {
  icon: ReactNode;
  title: string;
  text: string;
  active?: boolean;
}

export const SHORT_FLOW: FlowStep[] = [
  { icon: <FileSpreadsheet />, title: "GPU CSV", text: "Recorded GPU telemetry" },
  { icon: <Database />, title: "Python processing", text: "Mapping and 1 s rows" },
  { icon: <Layers />, title: "XGBoost prediction", text: "Peak GPU temperature" },
  { icon: <Cpu />, title: "ESP32", text: "USB serial, protocol v7" },
  { icon: <Fan />, title: "Fan control", text: "Tier sets fan PWM" },
  { icon: <Thermometer />, title: "Sensor feedback", text: "DS18B20 and tachometer" },
];

export const FULL_FLOW: FlowStep[] = [
  { icon: <Gauge />, title: "GPU telemetry", text: "Seven GPU readings logged by nvidia-smi or HWiNFO" },
  { icon: <FileSpreadsheet />, title: "CSV preprocessing", text: "Columns mapped to the seven model inputs and checked" },
  { icon: <Timer />, title: "One-second aggregation", text: "Samples averaged or interpolated to a steady 1 Hz" },
  { icon: <Layers />, title: "XGBoost peak prediction", text: "The longest eligible model predicts every 10 s" },
  { icon: <Database />, title: "Cooling-tier decision", text: "Predicted peak selects Low, Medium, High or Critical" },
  { icon: <Cpu />, title: "ESP32 actuation", text: "Firmware applies fan and heater PWM within its limits" },
  { icon: <Thermometer />, title: "DS18B20 / fan feedback", text: "Rig temperature, RPM and safety state return to the PC" },
];

export function FlowDiagram({ steps, wide }: { steps: FlowStep[]; wide?: boolean }) {
  return (
    <ol className={cn("grid gap-3", wide ? "sm:grid-cols-2 xl:grid-cols-7" : "grid-cols-2 md:grid-cols-3 xl:grid-cols-6")}>
      {steps.map((step, i) => (
        <li key={step.title} className="relative">
          <div className={cn("well flex h-full flex-col gap-2 p-3", step.active && "ring-1 ring-primary/50")}>
            <div className="flex items-center justify-between">
              <span className={cn("tactile grid size-9 place-items-center rounded-full [&_svg]:size-4", step.active ? "lit" : "text-muted-foreground")}>{step.icon}</span>
              <span className="text-[10px] font-semibold text-muted-foreground">{String(i + 1).padStart(2, "0")}</span>
            </div>
            <p className="text-xs font-semibold text-foreground">{step.title}</p>
            <p className="text-[11px] leading-relaxed text-muted-foreground">{step.text}</p>
          </div>
          {i < steps.length - 1 ? (
            <ChevronRight className="absolute -right-3 top-1/2 z-10 hidden size-4 -translate-y-1/2 text-muted-foreground xl:block" aria-hidden />
          ) : null}
        </li>
      ))}
    </ol>
  );
}
