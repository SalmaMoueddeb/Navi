import { useState } from "react";
import { Brain, Eye, Hand, Volume2, type LucideIcon } from "lucide-react";

type Need = {
  id: string;
  icon: LucideIcon;
  label: string;
  note: string;
  fontSize: number;
  lineHeight: number;
  gap: number;
  targetHeight: number;
  contrast: number;
  voice: boolean;
  copy: string;
};

const NEEDS: Need[] = [
  {
    id: "default",
    icon: Eye,
    label: "As shipped",
    note: "The page as its designers built it — dense, small targets, hidden actions.",
    fontSize: 13,
    lineHeight: 1.35,
    gap: 6,
    targetHeight: 30,
    contrast: 0.55,
    voice: false,
    copy: "Your appointment with Dr. Okafor is confirmed for Tuesday 14 May at 09:20 in Clinic B, second floor. Please arrive ten minutes early and bring your repeat prescription list.",
  },
  {
    id: "motor",
    icon: Hand,
    label: "Motor & tremor",
    note: "Targets grow, spacing opens up, stray taps are forgiven.",
    fontSize: 16,
    lineHeight: 1.6,
    gap: 16,
    targetHeight: 60,
    contrast: 0.8,
    voice: false,
    copy: "Appointment confirmed. Tuesday 14 May, 09:20. Clinic B, second floor. Arrive ten minutes early.",
  },
  {
    id: "vision",
    icon: Volume2,
    label: "Vision & voice",
    note: "The page becomes a conversation, spoken step by step.",
    fontSize: 22,
    lineHeight: 1.5,
    gap: 14,
    targetHeight: 66,
    contrast: 1,
    voice: true,
    copy: "Appointment confirmed: Tuesday 14 May at 9:20 in the morning. Clinic B, second floor. Say “repeat” to hear that again.",
  },
  {
    id: "cognitive",
    icon: Brain,
    label: "Cognitive load",
    note: "Jargon, ads and clutter stripped to one core message and one action.",
    fontSize: 18,
    lineHeight: 1.75,
    gap: 18,
    targetHeight: 58,
    contrast: 0.9,
    voice: false,
    copy: "You have a doctor’s appointment. Tuesday, 9:20 in the morning. Come 10 minutes early.",
  },
];

/** Live playground: pick a need, watch the same page re-render in place. */
export function NeedsPlayground() {
  const [active, setActive] = useState(1);
  const n = NEEDS[active]!;

  return (
    <div className="gradient-ring overflow-hidden rounded-[2.25rem] bg-glass shadow-[var(--shadow-lift)] backdrop-blur-xl">
      <div className="grid gap-0 lg:grid-cols-[0.85fr_1.15fr]">
        {/* controls */}
        <div className="border-b border-glass-border p-8 lg:border-b-0 lg:border-r md:p-10">
          <h3 className="font-display text-2xl leading-tight md:text-3xl">
            Tap a need. Watch the page change.
          </h3>
          <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
            Navi reads tremor, zoom, scroll hesitation and ambient light — then rewrites the page in
            real time. It adapts to needs, never to a diagnosis.
          </p>

          <div className="mt-7 space-y-2.5">
            {NEEDS.map((need, i) => {
              const isActive = i === active;
              return (
                <button
                  key={need.id}
                  onClick={() => setActive(i)}
                  aria-pressed={isActive}
                  className="group flex w-full items-center gap-3.5 rounded-2xl p-3.5 text-left transition-all duration-300"
                  style={{
                    backgroundImage: isActive ? "var(--gradient-hero)" : undefined,
                    background: isActive ? undefined : "var(--glass)",
                    boxShadow: isActive ? "var(--shadow-soft)" : undefined,
                    transform: isActive ? "translateX(4px)" : undefined,
                  }}
                >
                  <span
                    className="grid h-10 w-10 shrink-0 place-items-center rounded-xl transition-colors"
                    style={{
                      background: isActive ? "oklch(1 0 0 / 0.2)" : "var(--gradient-sky)",
                    }}
                  >
                    <need.icon
                      className={`h-4.5 w-4.5 ${isActive ? "text-primary-foreground" : "text-primary-foreground"}`}
                    />
                  </span>
                  <span className="min-w-0">
                    <span
                      className={`block text-sm font-semibold ${isActive ? "text-primary-foreground" : ""}`}
                    >
                      {need.label}
                    </span>
                    <span
                      className={`block text-xs leading-snug ${isActive ? "text-primary-foreground/80" : "text-muted-foreground"}`}
                    >
                      {need.note}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* live preview */}
        <div className="relative p-8 md:p-10" style={{ background: "var(--gradient-soft)" }}>
          <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-[0.2em] text-muted-foreground">
            <span>nhs.uk / appointments</span>
            <span className="flex items-center gap-1.5 text-secondary">
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-secondary" />
              adapting live
            </span>
          </div>

          <div
            className="mt-6 rounded-3xl bg-glass p-6 backdrop-blur transition-all duration-500 ease-out"
            style={{ gap: n.gap }}
          >
            <p
              className="font-display transition-all duration-500 ease-out"
              style={{ fontSize: n.fontSize + 4, lineHeight: n.lineHeight }}
            >
              Appointment confirmed
            </p>
            <p
              className="transition-all duration-500 ease-out"
              style={{
                fontSize: n.fontSize,
                lineHeight: n.lineHeight,
                marginTop: n.gap,
                color: `oklch(0.22 0.05 270 / ${n.contrast})`,
              }}
            >
              {n.copy}
            </p>

            {n.voice && (
              <div className="mt-5 flex items-center gap-3 rounded-2xl bg-background/50 px-4 py-3">
                <span className="flex h-7 items-end gap-[3px]">
                  {Array.from({ length: 14 }).map((_, i) => (
                    <span
                      key={i}
                      className="w-[3px] rounded-full"
                      style={{
                        height: `${25 + Math.abs(Math.sin(i * 1.6)) * 70}%`,
                        backgroundImage: "var(--gradient-hero)",
                      }}
                    />
                  ))}
                </span>
                <span className="text-xs font-medium text-secondary">Reading aloud…</span>
              </div>
            )}

            <div
              className="flex flex-col transition-all duration-500 ease-out"
              style={{ gap: Math.max(8, n.gap), marginTop: n.gap + 10 }}
            >
              <span
                className="grid place-items-center rounded-2xl px-4 font-semibold text-primary-foreground transition-all duration-500"
                style={{
                  height: n.targetHeight,
                  fontSize: n.fontSize,
                  backgroundImage: "var(--gradient-hero)",
                }}
              >
                Add to my calendar
              </span>
              <span
                className="grid place-items-center rounded-2xl bg-background/60 px-4 font-semibold transition-all duration-500"
                style={{ height: n.targetHeight, fontSize: n.fontSize }}
              >
                Reschedule
              </span>
            </div>
          </div>

          <dl className="mt-6 grid grid-cols-3 gap-3 text-center">
            {[
              { k: "Text size", v: `${n.fontSize}px` },
              { k: "Tap target", v: `${n.targetHeight}px` },
              { k: "Voice", v: n.voice ? "On" : "Off" },
            ].map((s) => (
              <div key={s.k} className="rounded-2xl bg-glass px-2 py-3 backdrop-blur">
                <dt className="text-[10px] uppercase tracking-widest text-muted-foreground">
                  {s.k}
                </dt>
                <dd className="mt-1 font-display text-lg">{s.v}</dd>
              </div>
            ))}
          </dl>
        </div>
      </div>
    </div>
  );
}
