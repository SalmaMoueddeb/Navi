import { createFileRoute } from "@tanstack/react-router";
import { ArrowDown, Sparkles, Zap } from "lucide-react";
import { AuroraBackground } from "@/components/navi/AuroraBackground";
import { SiteHeader } from "@/components/navi/SiteHeader";
import { Hero } from "@/components/navi/Hero";
import { AdaptationMarquee } from "@/components/navi/AdaptationMarquee";
import { TransformSlider } from "@/components/navi/TransformSlider";
import { FeatureOrbit } from "@/components/navi/FeatureOrbit";
import { NeedsPlayground } from "@/components/navi/NeedsPlayground";
import { CtaSection } from "@/components/navi/CtaSection";
import { Reveal } from "@/components/navi/Reveal";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Navi — The AI App That Rewrites Any Website Around You" },
      {
        name: "description",
        content:
          "Navi is a generative AI mobile app that rebuilds any website live around your vision, hands and attention — voice navigation, page simplification and a paper scanner.",
      },
      { property: "og:title", content: "Navi — The AI App That Rewrites Any Website Around You" },
      {
        property: "og:description",
        content:
          "Say “Hey Navi” and browse your way: adaptive layouts, voice control, simplified pages and OCR help for paper.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: Index,
});

const JOURNEY = [
  {
    step: "01",
    problem: "Interfaces throw everything at you at once.",
    solution: "Navi keeps the one thing you came for and hides the rest.",
  },
  {
    step: "02",
    problem: "Tiny buttons and buried menus fight your hands.",
    solution: "Targets grow, spacing opens, stray taps are forgiven.",
  },
  {
    step: "03",
    problem: "Forms demand a dozen repetitive manual steps.",
    solution: "Navi fills them for you and asks only to confirm.",
  },
  {
    step: "04",
    problem: "Accessibility tools need setup and never adapt.",
    solution: "Navi learns from how you browse — no settings screen.",
  },
];

function Index() {
  return (
    <div id="top" className="relative min-h-screen">
      <AuroraBackground />
      <SiteHeader />

      <main>
        <Hero />

        <Reveal>
          <div className="mx-auto max-w-6xl px-6">
            <AdaptationMarquee />
          </div>
        </Reveal>

        {/* TRANSFORM */}
        <section id="transform" className="mx-auto max-w-6xl px-6 py-28">
          <Reveal>
            <div className="flex flex-col gap-6 md:flex-row md:items-end md:justify-between">
              <div>
                <span className="inline-flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.24em] text-secondary">
                  <Zap className="h-3.5 w-3.5" /> Same page, rebuilt
                </span>
                <h2 className="mt-4 max-w-2xl text-[clamp(2rem,4.4vw,3.25rem)] font-semibold leading-[1.03]">
                  Drag the line. Watch a website stop fighting you.
                </h2>
              </div>
              <p className="max-w-sm text-muted-foreground">
                Navi dehydrates the original page into a semantic map, then rebuilds it around your
                profile — layout, language, contrast and voice included.
              </p>
            </div>
          </Reveal>

          <Reveal delay={120} className="mt-10">
            <TransformSlider />
          </Reveal>

          <Reveal delay={200}>
            <p className="mt-5 flex items-center justify-center gap-2 text-xs text-muted-foreground">
              <ArrowDown className="h-3.5 w-3.5" /> drag anywhere on the panel to compare
            </p>
          </Reveal>
        </section>

        {/* JOURNEY */}
        <section className="mx-auto max-w-6xl px-6 pb-28">
          <Reveal>
            <h2 className="max-w-2xl text-[clamp(2rem,4.4vw,3.25rem)] font-semibold leading-[1.03]">
              The web assumes perfect eyes, steady hands and calm attention.
            </h2>
          </Reveal>

          <div className="relative mt-14">
            <div
              className="absolute left-[1.4rem] top-0 hidden h-full w-px md:block"
              style={{ backgroundImage: "var(--gradient-hero)", opacity: 0.35 }}
            />
            <div className="space-y-5">
              {JOURNEY.map((j, i) => (
                <Reveal key={j.step} delay={i * 90}>
                  <div className="group relative grid gap-4 md:grid-cols-[3rem_1fr_1fr] md:items-center">
                    <span
                      className="grid h-11 w-11 place-items-center rounded-full font-display text-xs font-semibold text-primary-foreground shadow-[var(--shadow-soft)] transition-transform duration-300 group-hover:scale-110"
                      style={{ backgroundImage: "var(--gradient-hero)" }}
                    >
                      {j.step}
                    </span>
                    <p className="text-base text-muted-foreground line-through decoration-destructive/40 decoration-2">
                      {j.problem}
                    </p>
                    <p className="flex items-start gap-2.5 rounded-2xl bg-glass p-4 font-display text-base leading-snug backdrop-blur transition-transform duration-300 group-hover:-translate-y-0.5">
                      <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-secondary" />
                      {j.solution}
                    </p>
                  </div>
                </Reveal>
              ))}
            </div>
          </div>
        </section>

        {/* FEATURES */}
        <section id="features" className="mx-auto max-w-6xl px-6 pb-28">
          <Reveal>
            <div className="max-w-2xl">
              <span className="text-[11px] font-semibold uppercase tracking-[0.24em] text-secondary">
                Everything Navi does
              </span>
              <h2 className="mt-4 text-[clamp(2rem,4.4vw,3.25rem)] font-semibold leading-[1.03]">
                One companion, orbiting a single profile.
              </h2>
            </div>
          </Reveal>
          <Reveal delay={120} className="mt-14">
            <FeatureOrbit />
          </Reveal>
        </section>

        {/* NEEDS */}
        <section id="needs" className="mx-auto max-w-6xl px-6 pb-28">
          <Reveal>
            <NeedsPlayground />
          </Reveal>
        </section>

        {/* CTA */}
        <section id="get" className="mx-auto max-w-6xl px-6 pb-24">
          <Reveal>
            <CtaSection />
          </Reveal>
        </section>
      </main>

      <footer className="mx-auto max-w-6xl px-6 pb-12 text-center text-xs text-muted-foreground">
        © {new Date().getFullYear()} Navi · Built with people with reduced mobility and impairments
        at the centre. Navi is an AI and may make mistakes.
      </footer>
    </div>
  );
}
