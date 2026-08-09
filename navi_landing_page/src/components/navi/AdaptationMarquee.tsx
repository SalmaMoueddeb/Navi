const ITEMS = [
  "bigger tap targets",
  "read aloud",
  "no ads",
  "one clear action",
  "dimmed for night",
  "tremor forgiving",
  "plain language",
  "hands-free",
  "high contrast",
  "OCR for paper",
  "step-by-step",
  "voice only",
];

/** Continuously scrolling band of live adaptations. */
export function AdaptationMarquee() {
  return (
    <div
      className="relative flex overflow-hidden py-5"
      style={{
        maskImage: "linear-gradient(90deg, transparent, #000 12%, #000 88%, transparent)",
      }}
    >
      <div className="marquee-track flex shrink-0 items-center gap-4 pr-4">
        {[...ITEMS, ...ITEMS].map((item, i) => (
          <span
            key={`${item}-${i}`}
            className="flex shrink-0 items-center gap-2.5 rounded-full bg-glass px-5 py-2.5 text-sm font-medium backdrop-blur"
          >
            <span
              className="h-1.5 w-1.5 rounded-full"
              style={{ backgroundImage: "var(--gradient-hero)" }}
            />
            {item}
          </span>
        ))}
      </div>
    </div>
  );
}
