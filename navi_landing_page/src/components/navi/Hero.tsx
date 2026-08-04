import { useEffect, useMemo, useState } from "react";
import { ChevronRight, Mic, Send, Sparkles } from "lucide-react";
import { NaviOrb } from "./NaviOrb";

const COMMANDS = [
  "Hey Navi, book me a train to Lyon.",
  "Hey Navi, this page is too bright.",
  "Hey Navi, read this letter out loud.",
  "Hey Navi, order my usual groceries.",
];

const STEPS: Record<number, string[]> = {
  0: ["Opening trainline.com", "Simplifying the booking form", "Reading options aloud"],
  1: ["Dimming the palette", "Raising contrast to AAA", "Enlarging tap targets"],
  2: ["Camera ready — scanning", "Extracting 412 words", "Speaking a plain summary"],
  3: ["Recalling your last basket", "Filling 9 fields for you", "Waiting for your confirm"],
};

function useTypewriter(text: string, speed = 45) {
  const [out, setOut] = useState("");
  useEffect(() => {
    setOut("");
    let i = 0;
    const id = setInterval(() => {
      i += 1;
      setOut(text.slice(0, i));
      if (i >= text.length) clearInterval(id);
    }, speed);
    return () => clearInterval(id);
  }, [text, speed]);
  return out;
}

export function Hero() {
  const [index, setIndex] = useState(0);
  const [mode, setMode] = useState<"voice" | "text">("voice");
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const current = COMMANDS[index] ?? COMMANDS[0]!;
  const typed = useTypewriter(current);
  const done = typed.length === current.length;

  useEffect(() => {
    if (!done) return;
    const id = setTimeout(() => setIndex((i) => (i + 1) % COMMANDS.length), 2600);
    return () => clearTimeout(id);
  }, [done, index]);

  const steps = useMemo(() => STEPS[index] ?? [], [index]);

  return (
    <section className="relative mx-auto grid max-w-6xl items-center gap-16 px-6 pb-28 pt-8 lg:grid-cols-[1.05fr_0.95fr]">
      <div>
        <span className="gradient-ring inline-flex items-center gap-2 rounded-full bg-glass px-3.5 py-1.5 text-xs font-medium text-secondary backdrop-blur">
          <span className="relative flex h-1.5 w-1.5">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-primary opacity-75" />
            <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-primary" />
          </span>
          Always listening for “Hey Navi”
        </span>

        <h1 className="mt-6 text-[clamp(2.75rem,6vw,4.5rem)] font-semibold leading-[0.98]">
          The web,
          <br />
          <span className="text-gradient">rewritten</span> around you.
        </h1>

        <p className="mt-6 max-w-xl text-lg leading-relaxed text-muted-foreground">
          Navi is a generative AI companion that rebuilds any website live — around your vision,
          your hands, your attention, your surroundings. No settings menus. No labels. Just ask.
        </p>

        {/* live command console */}
        <div className="gradient-ring mt-9 max-w-xl rounded-3xl bg-glass p-1.5 shadow-[var(--shadow-soft)] backdrop-blur-xl">
          <div className="flex rounded-[1.15rem] bg-background/40 p-1">
            {(["voice", "text"] as const).map((m) => (
              <button
                key={m}
                onClick={() => setMode(m)}
                aria-pressed={mode === m}
                className={`flex flex-1 items-center justify-center gap-2 rounded-2xl px-4 py-2 text-xs font-semibold capitalize transition-all duration-300 ${
                  mode === m
                    ? "text-primary-foreground shadow-[var(--shadow-soft)]"
                    : "text-muted-foreground hover:text-foreground"
                }`}
                style={mode === m ? { backgroundImage: "var(--gradient-hero)" } : undefined}
              >
                {m === "voice" ? <Mic className="h-3.5 w-3.5" /> : <Send className="h-3.5 w-3.5" />}
                {m}
              </button>
            ))}
          </div>

          <div className="px-4 pb-4 pt-4">
            <p className="min-h-[3.25rem] font-display text-lg leading-snug">
              {typed}
              <span className="ml-0.5 inline-block h-5 w-[2px] translate-y-0.5 animate-pulse bg-primary align-middle" />
            </p>

            {/* waveform reacts while typing */}
            <div className="mt-1 flex h-8 items-end gap-[3px]">
              {Array.from({ length: 34 }).map((_, i) => (
                <span
                  key={i}
                  className="w-full rounded-full transition-all duration-200"
                  style={{
                    height:
                      !mounted || done
                        ? "12%"
                        : `${Math.round(18 + Math.abs(Math.sin(i * 1.7 + typed.length)) * 78)}%`,
                    backgroundImage: "var(--gradient-hero)",
                    opacity: done ? 0.25 : 0.85,
                  }}
                />
              ))}
            </div>

            <ul className="mt-4 space-y-2">
              {steps.map((s, i) => (
                <li
                  key={s}
                  className="flex items-center gap-2.5 text-sm text-muted-foreground transition-all duration-500"
                  style={{
                    opacity: typed.length > (i + 1) * (current.length / 4) ? 1 : 0.25,
                    transform:
                      typed.length > (i + 1) * (current.length / 4)
                        ? "translateX(0)"
                        : "translateX(-6px)",
                  }}
                >
                  <Sparkles className="h-3.5 w-3.5 shrink-0 text-secondary" />
                  {s}
                </li>
              ))}
            </ul>
          </div>
        </div>

        <div className="mt-9 flex flex-wrap items-center gap-3">
          <a
            href="#get"
            className="group inline-flex items-center gap-2 rounded-full px-7 py-3.5 text-sm font-semibold text-primary-foreground shadow-[var(--shadow-glow)] transition-transform duration-300 hover:-translate-y-0.5"
            style={{ backgroundImage: "var(--gradient-hero)" }}
          >
            Try Navi free
            <ChevronRight className="h-4 w-4 transition-transform group-hover:translate-x-1" />
          </a>
          <a
            href="#transform"
            className="inline-flex items-center gap-2 rounded-full bg-glass px-7 py-3.5 text-sm font-semibold backdrop-blur transition-colors hover:text-secondary"
          >
            Watch a page adapt
          </a>
        </div>
      </div>

      {/* phone with the orb */}
      <div className="relative mx-auto w-full max-w-[22rem]">
        <div
          className="spin-slow absolute left-1/2 top-1/2 -z-10 h-[30rem] w-[30rem] -translate-x-1/2 -translate-y-1/2 rounded-full opacity-30 blur-3xl"
          style={{ background: "var(--gradient-aurora)" }}
        />
        <div className="float-slow gradient-ring relative rounded-[2.75rem] bg-glass p-3 shadow-[var(--shadow-lift)] backdrop-blur-2xl">
          <div
            className="relative overflow-hidden rounded-[2.25rem] px-6 pb-8 pt-6"
            style={{ background: "var(--gradient-soft)" }}
          >
            <div className="mx-auto h-1.5 w-16 rounded-full bg-foreground/20" />
            <p className="mt-6 text-center text-sm text-muted-foreground">
              How would you like to browse today?
            </p>
            <NaviOrb className="mx-auto my-7" size={168} listening={!done} />
            <p className="text-center font-display text-base">
              {done ? "Ready when you are." : "Listening…"}
            </p>
            <div className="mt-6 space-y-2.5">
              {[
                { host: "🚆", name: "trainline.com", tag: "Travel · simplified" },
                { host: "⚕️", name: "nhs.uk", tag: "Health · read aloud" },
                { host: "🍝", name: "bbc.co.uk/recipes", tag: "Food · big targets" },
              ].map((s) => (
                <div
                  key={s.name}
                  className="group flex items-center gap-3 rounded-2xl bg-glass p-3 backdrop-blur transition-all duration-300 hover:translate-x-1 hover:shadow-[var(--shadow-soft)]"
                >
                  <span
                    className="grid h-9 w-9 place-items-center rounded-xl text-base"
                    style={{ background: "var(--gradient-sky)" }}
                    aria-hidden
                  >
                    {s.host}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold">{s.name}</span>
                    <span className="block text-[11px] text-muted-foreground">{s.tag}</span>
                  </span>
                  <ChevronRight className="h-4 w-4 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
