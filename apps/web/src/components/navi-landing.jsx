"use client";
import { useState, useEffect, useRef } from "react";
import { motion, useInView, AnimatePresence } from "framer-motion";
import {
  Eye, Keyboard, Mouse, Mic, MonitorSmartphone, Sparkles,
  ArrowRight, Layout, MessageSquare, Brain, Settings,
  Play, ChevronRight, Check, X, Minus
} from "lucide-react";

/* ─── palette ─── */
const C = {
  blue: "#1877F2",
  purple: "#702DED",
  sky: "#73B2E9",
  lavender: "#CC94E7",
  white: "#FFFFFF",
  black: "#000000",
};

/* ─── reusable fade-in wrapper ─── */
function Reveal({ children, className = "", delay = 0 }) {
  const ref = useRef(null);
  const inView = useInView(ref, { once: true, margin: "-60px" });
  return (
    <motion.div
      ref={ref}
      initial={{ opacity: 0, y: 32 }}
      animate={inView ? { opacity: 1, y: 0 } : {}}
      transition={{ duration: 0.7, delay, ease: [0.25, 0.1, 0.25, 1] }}
      className={className}
    >
      {children}
    </motion.div>
  );
}

/* ─── floating orb ─── */
function Orb({ size = 48, className = "" }) {
  return (
    <motion.div
      className={className}
      animate={{ y: [0, -10, 0], scale: [1, 1.04, 1] }}
      transition={{ duration: 5, repeat: Infinity, ease: "easeInOut" }}
      style={{
        width: size, height: size, borderRadius: "50%",
        background: `radial-gradient(circle at 35% 35%, ${C.sky}, ${C.blue}, ${C.purple})`,
        boxShadow: `0 0 ${size * 0.8}px ${C.blue}44, 0 0 ${size * 1.6}px ${C.purple}22`,
        flexShrink: 0,
      }}
    />
  );
}

/* ─── glass card ─── */
function Glass({ children, className = "", style = {}, glow = false, ...rest }) {
  return (
    <motion.div
      className={className}
      whileHover={{ y: -4, scale: 1.01 }}
      transition={{ type: "spring", stiffness: 260, damping: 20 }}
      style={{
        background: "rgba(255,255,255,0.55)",
        backdropFilter: "blur(24px)",
        WebkitBackdropFilter: "blur(24px)",
        borderRadius: 28,
        border: "1px solid rgba(255,255,255,0.7)",
        boxShadow: glow
          ? `0 8px 40px ${C.blue}18, 0 0 80px ${C.purple}10`
          : "0 4px 24px rgba(0,0,0,0.04)",
        ...style,
      }}
      {...rest}
    >
      {children}
    </motion.div>
  );
}

/* ─── gradient text ─── */
function GradientText({ children, from = C.blue, to = C.purple, style = {} }) {
  return (
    <span
      style={{
        background: `linear-gradient(135deg, ${from}, ${to})`,
        WebkitBackgroundClip: "text",
        WebkitTextFillColor: "transparent",
        ...style,
      }}
    >
      {children}
    </span>
  );
}

/* ─── buttons ─── */
function PrimaryBtn({ children, icon }) {
  return (
    <motion.button
      whileHover={{ scale: 1.04 }}
      whileTap={{ scale: 0.97 }}
      style={{
        background: `linear-gradient(135deg, ${C.blue}, ${C.purple})`,
        color: "#fff",
        border: "none",
        borderRadius: 16,
        padding: "16px 36px",
        fontSize: 16,
        fontWeight: 600,
        cursor: "pointer",
        display: "inline-flex",
        alignItems: "center",
        gap: 8,
        boxShadow: `0 4px 20px ${C.blue}30`,
        fontFamily: "inherit",
      }}
    >
      {children}
      {icon || <ArrowRight size={18} />}
    </motion.button>
  );
}

function SecondaryBtn({ children, icon }) {
  return (
    <motion.button
      whileHover={{ scale: 1.04 }}
      whileTap={{ scale: 0.97 }}
      style={{
        background: "rgba(255,255,255,0.6)",
        backdropFilter: "blur(12px)",
        color: C.black,
        border: `1px solid rgba(0,0,0,0.08)`,
        borderRadius: 16,
        padding: "16px 36px",
        fontSize: 16,
        fontWeight: 500,
        cursor: "pointer",
        display: "inline-flex",
        alignItems: "center",
        gap: 8,
        fontFamily: "inherit",
      }}
    >
      {children}
      {icon}
    </motion.button>
  );
}

/* ─── section wrapper ─── */
function Section({ children, style = {}, id }) {
  return (
    <section
      id={id}
      style={{
        padding: "100px 24px",
        maxWidth: 1200,
        margin: "0 auto",
        position: "relative",
        ...style,
      }}
    >
      {children}
    </section>
  );
}

function SectionLabel({ children }) {
  return (
    <Reveal>
      <p
        style={{
          fontSize: 13,
          fontWeight: 600,
          textTransform: "uppercase",
          letterSpacing: 2,
          color: C.blue,
          marginBottom: 16,
        }}
      >
        {children}
      </p>
    </Reveal>
  );
}

/* ═══════════════════════════════════════════
   HERO
   ═══════════════════════════════════════════ */
function Hero() {
  return (
    <section
      style={{
        minHeight: "100vh",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: "120px 24px 80px",
        position: "relative",
        overflow: "hidden",
      }}
    >
      {/* subtle radial bg */}
      <div
        style={{
          position: "absolute",
          inset: 0,
          background: `radial-gradient(ellipse 70% 50% at 50% 40%, ${C.sky}12, transparent 70%),
                       radial-gradient(ellipse 50% 40% at 70% 60%, ${C.lavender}0a, transparent 60%)`,
          pointerEvents: "none",
        }}
      />

      <div
        style={{
          maxWidth: 1200,
          width: "100%",
          display: "flex",
          alignItems: "center",
          gap: 64,
          flexWrap: "wrap",
          justifyContent: "center",
          position: "relative",
          zIndex: 1,
        }}
      >
        {/* left */}
        <div style={{ flex: "1 1 480px", maxWidth: 580 }}>
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.8, delay: 0.1 }}
            style={{ marginBottom: 24 }}
          >
            <Orb size={44} />
          </motion.div>

          <motion.h1
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.8, delay: 0.25 }}
            style={{
              fontSize: "clamp(36px, 5vw, 60px)",
              fontWeight: 700,
              lineHeight: 1.1,
              letterSpacing: "-0.02em",
              marginBottom: 24,
              color: C.black,
            }}
          >
            <GradientText>Accessibility</GradientText>, powered by AI.
            <br />
            Designed for <GradientText from={C.sky} to={C.lavender}>everyone</GradientText>.
          </motion.h1>

          <motion.p
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.8, delay: 0.4 }}
            style={{
              fontSize: 18,
              lineHeight: 1.7,
              color: "rgba(0,0,0,0.55)",
              maxWidth: 480,
              marginBottom: 40,
              fontWeight: 400,
            }}
          >
            Navi understands how you interact with technology and adapts websites
            and digital experiences to fit your needs—not the other way around.
          </motion.p>

          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.8, delay: 0.55 }}
            style={{ display: "flex", gap: 16, flexWrap: "wrap" }}
          >
            <PrimaryBtn>Try Navi</PrimaryBtn>
            <SecondaryBtn icon={<Play size={16} />}>Watch Demo</SecondaryBtn>
          </motion.div>
        </div>

        {/* right – floating assistant mockup */}
        <motion.div
          initial={{ opacity: 0, x: 40, scale: 0.95 }}
          animate={{ opacity: 1, x: 0, scale: 1 }}
          transition={{ duration: 1, delay: 0.4, ease: [0.25, 0.1, 0.25, 1] }}
          style={{ flex: "1 1 340px", maxWidth: 420 }}
        >
          <Glass glow style={{ padding: 0, overflow: "hidden" }}>
            {/* top bar */}
            <div
              style={{
                padding: "20px 24px 16px",
                display: "flex",
                alignItems: "center",
                gap: 12,
                borderBottom: "1px solid rgba(0,0,0,0.04)",
              }}
            >
              <Orb size={28} />
              <span style={{ fontWeight: 600, fontSize: 15 }}>Navi Assistant</span>
              <span
                style={{
                  marginLeft: "auto",
                  fontSize: 11,
                  fontWeight: 500,
                  color: C.blue,
                  background: `${C.blue}10`,
                  padding: "3px 10px",
                  borderRadius: 20,
                }}
              >
                Active
              </span>
            </div>

            {/* chat */}
            <div style={{ padding: 24, display: "flex", flexDirection: "column", gap: 16 }}>
              <div
                style={{
                  background: `linear-gradient(135deg, ${C.blue}0c, ${C.purple}0c)`,
                  borderRadius: 16,
                  padding: "14px 18px",
                  fontSize: 14,
                  color: "rgba(0,0,0,0.7)",
                  lineHeight: 1.6,
                  maxWidth: "85%",
                }}
              >
                <span style={{ fontWeight: 600, color: C.blue, fontSize: 12 }}>You</span>
                <br />
                Book an appointment with my doctor.
              </div>

              <div
                style={{
                  background: `linear-gradient(135deg, ${C.blue}08, ${C.lavender}0a)`,
                  borderRadius: 16,
                  padding: "14px 18px",
                  fontSize: 14,
                  color: "rgba(0,0,0,0.7)",
                  lineHeight: 1.6,
                  maxWidth: "90%",
                  alignSelf: "flex-end",
                }}
              >
                <span style={{ fontWeight: 600, fontSize: 12 }}>
                  <GradientText>Navi</GradientText>
                </span>
                <br />
                I found 3 available slots with Dr. Chen this week. Want me to book the earliest one on Thursday at 10 AM?
              </div>

              {/* action chips */}
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                {["Yes, book it", "Show all slots", "Call instead"].map((t) => (
                  <span
                    key={t}
                    style={{
                      fontSize: 12,
                      fontWeight: 500,
                      padding: "8px 16px",
                      borderRadius: 20,
                      border: `1px solid ${C.blue}20`,
                      color: C.blue,
                      background: `${C.blue}06`,
                    }}
                  >
                    {t}
                  </span>
                ))}
              </div>
            </div>
          </Glass>
        </motion.div>
      </div>
    </section>
  );
}

/* ═══════════════════════════════════════════
   THE PROBLEM
   ═══════════════════════════════════════════ */
function Problem() {
  return (
    <Section>
      <SectionLabel>The Problem</SectionLabel>
      <Reveal>
        <h2
          style={{
            fontSize: "clamp(30px, 4vw, 48px)",
            fontWeight: 700,
            lineHeight: 1.15,
            letterSpacing: "-0.02em",
            marginBottom: 24,
          }}
        >
          Technology isn't equally <GradientText>accessible</GradientText>.
        </h2>
      </Reveal>
      <Reveal delay={0.1}>
        <p
          style={{
            fontSize: 18,
            lineHeight: 1.8,
            color: "rgba(0,0,0,0.5)",
            maxWidth: 560,
            marginBottom: 56,
          }}
        >
          Millions of people struggle to use websites every day. Forms are confusing.
          Interfaces are overwhelming. Important actions are difficult to find.
          Accessibility tools often require manual setup—and only solve a small part
          of the problem.
        </p>
      </Reveal>

      {/* flow cards */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 24,
          flexWrap: "wrap",
          justifyContent: "center",
        }}
      >
        {/* before */}
        <Reveal delay={0.15}>
          <Glass style={{ padding: 32, minWidth: 220, textAlign: "center" }}>
            <p style={{ fontSize: 28, marginBottom: 8 }}>😵‍💫</p>
            <p style={{ fontWeight: 600, fontSize: 15, marginBottom: 6 }}>Complex websites</p>
            <p style={{ fontSize: 13, color: "rgba(0,0,0,0.4)", lineHeight: 1.5 }}>
              Small text · confusing layouts · hidden actions
            </p>
          </Glass>
        </Reveal>

        <Reveal delay={0.25}>
          <ChevronRight size={28} style={{ color: C.blue, flexShrink: 0 }} />
        </Reveal>

        {/* navi */}
        <Reveal delay={0.3}>
          <Glass
            glow
            style={{
              padding: 32,
              minWidth: 220,
              textAlign: "center",
              background: `linear-gradient(135deg, ${C.blue}0c, ${C.purple}0c)`,
            }}
          >
            <Orb size={36} className="" />
            <p style={{ fontWeight: 700, fontSize: 18, marginTop: 12 }}>
              <GradientText>Navi</GradientText>
            </p>
          </Glass>
        </Reveal>

        <Reveal delay={0.35}>
          <ChevronRight size={28} style={{ color: C.purple, flexShrink: 0 }} />
        </Reveal>

        {/* after */}
        <Reveal delay={0.4}>
          <Glass style={{ padding: 32, minWidth: 220, textAlign: "center" }}>
            <p style={{ fontSize: 28, marginBottom: 8 }}>✨</p>
            <p style={{ fontWeight: 600, fontSize: 15, marginBottom: 6 }}>Simple experience</p>
            <p style={{ fontSize: 13, color: "rgba(0,0,0,0.4)", lineHeight: 1.5 }}>
              Personalized · clear · effortless
            </p>
          </Glass>
        </Reveal>
      </div>
    </Section>
  );
}

/* ═══════════════════════════════════════════
   MEET NAVI – FEATURES
   ═══════════════════════════════════════════ */
const features = [
  {
    icon: <Eye size={24} />,
    title: "Understands you",
    desc: "Detects your preferred way of interacting—voice, keyboard, mouse, touch, reading speed, and navigation habits.",
  },
  {
    icon: <Layout size={24} />,
    title: "Simplifies websites",
    desc: "Removes clutter, highlights important actions, explains confusing pages, and creates cleaner layouts.",
  },
  {
    icon: <MessageSquare size={24} />,
    title: "AI Assistant",
    desc: '"Book an appointment." "Fill this form." "Find my doctor." Ask naturally—Navi handles the steps for you.',
  },
  {
    icon: <Brain size={24} />,
    title: "Remembers preferences",
    desc: "Keeps your preferred settings, learns over time, and creates a continuously personalized experience.",
  },
];

function MeetNavi() {
  return (
    <Section>
      <SectionLabel>Meet Navi</SectionLabel>
      <Reveal>
        <h2
          style={{
            fontSize: "clamp(30px, 4vw, 48px)",
            fontWeight: 700,
            lineHeight: 1.15,
            letterSpacing: "-0.02em",
            marginBottom: 16,
          }}
        >
          Your AI accessibility <GradientText from={C.sky} to={C.purple}>companion</GradientText>.
        </h2>
      </Reveal>
      <Reveal delay={0.1}>
        <p
          style={{
            fontSize: 18,
            color: "rgba(0,0,0,0.5)",
            lineHeight: 1.7,
            maxWidth: 540,
            marginBottom: 56,
          }}
        >
          Instead of forcing users to adapt to websites, Navi adapts websites to
          users. It becomes more personalized over time.
        </p>
      </Reveal>

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))",
          gap: 24,
        }}
      >
        {features.map((f, i) => (
          <Reveal key={f.title} delay={i * 0.1}>
            <Glass style={{ padding: 36, height: "100%" }}>
              <div
                style={{
                  width: 48,
                  height: 48,
                  borderRadius: 14,
                  background: `linear-gradient(135deg, ${C.blue}12, ${C.purple}12)`,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  color: C.blue,
                  marginBottom: 20,
                }}
              >
                {f.icon}
              </div>
              <h3 style={{ fontSize: 18, fontWeight: 700, marginBottom: 10 }}>{f.title}</h3>
              <p style={{ fontSize: 14, color: "rgba(0,0,0,0.5)", lineHeight: 1.7 }}>{f.desc}</p>
            </Glass>
          </Reveal>
        ))}
      </div>
    </Section>
  );
}

/* ═══════════════════════════════════════════
   HOW IT WORKS
   ═══════════════════════════════════════════ */
const steps = [
  { num: "1", label: "Open any website" },
  { num: "2", label: "Activate Navi" },
  { num: "3", label: "Tell Navi what you want" },
  { num: "4", label: "Navi guides you or completes the task" },
];

function HowItWorks() {
  return (
    <Section>
      <SectionLabel>How it works</SectionLabel>
      <Reveal>
        <h2
          style={{
            fontSize: "clamp(30px, 4vw, 48px)",
            fontWeight: 700,
            lineHeight: 1.15,
            letterSpacing: "-0.02em",
            marginBottom: 64,
          }}
        >
          Four steps. <GradientText>That's it.</GradientText>
        </h2>
      </Reveal>

      <div
        style={{
          display: "flex",
          gap: 20,
          overflowX: "auto",
          paddingBottom: 8,
        }}
      >
        {steps.map((s, i) => (
          <Reveal key={s.num} delay={i * 0.12} className="" style={{ minWidth: 220, flex: "1 1 220px" }}>
            <Glass style={{ padding: "36px 28px", textAlign: "center", height: "100%" }}>
              <div
                style={{
                  width: 44,
                  height: 44,
                  borderRadius: "50%",
                  background: `linear-gradient(135deg, ${C.blue}, ${C.purple})`,
                  color: "#fff",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  fontWeight: 700,
                  fontSize: 16,
                  margin: "0 auto 20px",
                }}
              >
                {s.num}
              </div>
              <p style={{ fontWeight: 600, fontSize: 15, lineHeight: 1.5 }}>{s.label}</p>
            </Glass>
          </Reveal>
        ))}
      </div>
    </Section>
  );
}

/* ═══════════════════════════════════════════
   DESIGNED FOR EVERYONE
   ═══════════════════════════════════════════ */
const personas = [
  { emoji: "👵", label: "Seniors", desc: "Navigate confidently." },
  { emoji: "👨‍🦯", label: "Visual impairments", desc: "Receive clearer guidance." },
  { emoji: "🧠", label: "Cognitive accessibility", desc: "Reduce complexity." },
  { emoji: "🧑‍🎓", label: "Students", desc: "Focus on what matters." },
  { emoji: "💼", label: "Professionals", desc: "Complete tasks faster." },
  { emoji: "🌍", label: "Anyone", desc: "A simpler web experience." },
];

function DesignedForEveryone() {
  return (
    <Section>
      <Reveal>
        <h2
          style={{
            fontSize: "clamp(30px, 4vw, 48px)",
            fontWeight: 700,
            lineHeight: 1.15,
            letterSpacing: "-0.02em",
            marginBottom: 56,
            textAlign: "center",
          }}
        >
          Designed for <GradientText from={C.sky} to={C.lavender}>everyone</GradientText>.
        </h2>
      </Reveal>

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))",
          gap: 20,
        }}
      >
        {personas.map((p, i) => (
          <Reveal key={p.label} delay={i * 0.08}>
            <Glass style={{ padding: "32px 24px", textAlign: "center", height: "100%" }}>
              <p style={{ fontSize: 32, marginBottom: 12 }}>{p.emoji}</p>
              <p style={{ fontWeight: 700, fontSize: 15, marginBottom: 6 }}>{p.label}</p>
              <p style={{ fontSize: 13, color: "rgba(0,0,0,0.45)", lineHeight: 1.5 }}>{p.desc}</p>
            </Glass>
          </Reveal>
        ))}
      </div>
    </Section>
  );
}

/* ═══════════════════════════════════════════
   ADAPTS
   ═══════════════════════════════════════════ */
const adaptItems = [
  "Larger text",
  "Better contrast",
  "Voice assistance",
  "Simplified layouts",
  "Reading assistance",
  "Personalized navigation",
];

function Adapts() {
  return (
    <Section>
      <SectionLabel>Adaptive</SectionLabel>
      <Reveal>
        <h2
          style={{
            fontSize: "clamp(30px, 4vw, 48px)",
            fontWeight: 700,
            lineHeight: 1.15,
            letterSpacing: "-0.02em",
            marginBottom: 16,
          }}
        >
          Accessibility that <GradientText>adapts</GradientText>.
        </h2>
      </Reveal>
      <Reveal delay={0.1}>
        <p
          style={{
            fontSize: 18,
            color: "rgba(0,0,0,0.5)",
            lineHeight: 1.7,
            maxWidth: 500,
            marginBottom: 48,
          }}
        >
          Instead of choosing an accessibility profile, Navi continuously learns
          and adjusts.
        </p>
      </Reveal>

      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          gap: 16,
        }}
      >
        {adaptItems.map((item, i) => (
          <Reveal key={item} delay={i * 0.08}>
            <Glass style={{ padding: "18px 28px", display: "flex", alignItems: "center", gap: 12 }}>
              <Check size={16} style={{ color: C.blue }} />
              <span style={{ fontSize: 15, fontWeight: 500 }}>{item}</span>
            </Glass>
          </Reveal>
        ))}
      </div>
    </Section>
  );
}

/* ═══════════════════════════════════════════
   WHY NAVI IS DIFFERENT
   ═══════════════════════════════════════════ */
const comparisonData = [
  {
    title: "Traditional Accessibility",
    items: [
      { text: "Static", ok: false },
      { text: "Manual setup", ok: false },
      { text: "One-size-fits-all", ok: false },
    ],
    highlight: false,
  },
  {
    title: "Browser Extensions",
    items: [
      { text: "Limited features", ok: false },
      { text: "Site-specific", ok: false },
      { text: "Mostly cosmetic", ok: false },
    ],
    highlight: false,
  },
  {
    title: "Navi",
    items: [
      { text: "AI-powered", ok: true },
      { text: "Personalized", ok: true },
      { text: "Learns continuously", ok: true },
      { text: "Works naturally", ok: true },
      { text: "Adapts over time", ok: true },
    ],
    highlight: true,
  },
];

function Comparison() {
  return (
    <Section>
      <SectionLabel>Why Navi is different</SectionLabel>
      <Reveal>
        <h2
          style={{
            fontSize: "clamp(30px, 4vw, 48px)",
            fontWeight: 700,
            lineHeight: 1.15,
            letterSpacing: "-0.02em",
            marginBottom: 56,
          }}
        >
          Not another <GradientText>overlay</GradientText>.
        </h2>
      </Reveal>

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))",
          gap: 24,
        }}
      >
        {comparisonData.map((col, i) => (
          <Reveal key={col.title} delay={i * 0.12}>
            <Glass
              glow={col.highlight}
              style={{
                padding: 36,
                height: "100%",
                ...(col.highlight
                  ? {
                      background: `linear-gradient(160deg, ${C.blue}0e, ${C.purple}0e)`,
                      border: `1px solid ${C.blue}28`,
                    }
                  : {}),
              }}
            >
              <h3
                style={{
                  fontSize: 18,
                  fontWeight: 700,
                  marginBottom: 24,
                }}
              >
                {col.highlight ? <GradientText>{col.title}</GradientText> : col.title}
              </h3>
              <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
                {col.items.map((item) => (
                  <div
                    key={item.text}
                    style={{ display: "flex", alignItems: "center", gap: 10, fontSize: 14 }}
                  >
                    {item.ok ? (
                      <Check size={16} style={{ color: C.blue }} />
                    ) : (
                      <Minus size={16} style={{ color: "rgba(0,0,0,0.2)" }} />
                    )}
                    <span style={{ color: item.ok ? C.black : "rgba(0,0,0,0.4)" }}>
                      {item.text}
                    </span>
                  </div>
                ))}
              </div>
            </Glass>
          </Reveal>
        ))}
      </div>
    </Section>
  );
}

/* ═══════════════════════════════════════════
   FINAL CTA
   ═══════════════════════════════════════════ */
function FinalCTA() {
  return (
    <section
      style={{
        padding: "120px 24px",
        textAlign: "center",
        position: "relative",
        overflow: "hidden",
      }}
    >
      <div
        style={{
          position: "absolute",
          inset: 0,
          background: `radial-gradient(ellipse 60% 50% at 50% 50%, ${C.blue}0c, transparent 70%),
                       radial-gradient(ellipse 40% 40% at 60% 60%, ${C.lavender}0a, transparent 60%)`,
          pointerEvents: "none",
        }}
      />
      <div style={{ position: "relative", zIndex: 1, maxWidth: 640, margin: "0 auto" }}>
        <Reveal>
          <Orb size={52} className="" style={{ margin: "0 auto 32px" }} />
        </Reveal>
        <Reveal delay={0.1}>
          <h2
            style={{
              fontSize: "clamp(30px, 4.5vw, 52px)",
              fontWeight: 700,
              lineHeight: 1.12,
              letterSpacing: "-0.02em",
              marginBottom: 20,
            }}
          >
            The web should adapt to <GradientText>people</GradientText>.
          </h2>
        </Reveal>
        <Reveal delay={0.2}>
          <p
            style={{
              fontSize: 18,
              color: "rgba(0,0,0,0.5)",
              lineHeight: 1.7,
              marginBottom: 44,
            }}
          >
            Navi is building a future where accessibility isn't an option—it's the
            default.
          </p>
        </Reveal>
        <Reveal delay={0.3}>
          <div style={{ display: "flex", gap: 16, justifyContent: "center", flexWrap: "wrap" }}>
            <PrimaryBtn>Get Started</PrimaryBtn>
            <SecondaryBtn>Learn More</SecondaryBtn>
          </div>
        </Reveal>
      </div>
    </section>
  );
}

/* ═══════════════════════════════════════════
   NAV + FOOTER
   ═══════════════════════════════════════════ */
function Nav() {
  return (
    <motion.nav
      initial={{ opacity: 0, y: -12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.6 }}
      style={{
        position: "fixed",
        top: 16,
        left: "50%",
        transform: "translateX(-50%)",
        zIndex: 100,
        background: "rgba(255,255,255,0.7)",
        backdropFilter: "blur(20px)",
        WebkitBackdropFilter: "blur(20px)",
        borderRadius: 20,
        border: "1px solid rgba(255,255,255,0.8)",
        boxShadow: "0 2px 20px rgba(0,0,0,0.04)",
        padding: "12px 28px",
        display: "flex",
        alignItems: "center",
        gap: 32,
        maxWidth: "calc(100% - 32px)",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
        <Orb size={22} />
        <span style={{ fontWeight: 700, fontSize: 17, letterSpacing: "-0.01em" }}>Navi</span>
      </div>
      <div
        style={{
          display: "flex",
          gap: 24,
          fontSize: 14,
          fontWeight: 500,
          color: "rgba(0,0,0,0.5)",
        }}
      >
        {["Features", "How it works", "About"].map((l) => (
          <a key={l} href="#" style={{ textDecoration: "none", color: "inherit" }}>
            {l}
          </a>
        ))}
      </div>
      <motion.button
        whileHover={{ scale: 1.04 }}
        whileTap={{ scale: 0.97 }}
        style={{
          marginLeft: "auto",
          background: `linear-gradient(135deg, ${C.blue}, ${C.purple})`,
          color: "#fff",
          border: "none",
          borderRadius: 12,
          padding: "8px 20px",
          fontSize: 13,
          fontWeight: 600,
          cursor: "pointer",
          fontFamily: "inherit",
        }}
      >
        Get Started
      </motion.button>
    </motion.nav>
  );
}

function Footer() {
  return (
    <footer
      style={{
        padding: "48px 24px",
        maxWidth: 1200,
        margin: "0 auto",
        display: "flex",
        justifyContent: "space-between",
        alignItems: "center",
        flexWrap: "wrap",
        gap: 24,
        borderTop: "1px solid rgba(0,0,0,0.04)",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <Orb size={18} />
        <span style={{ fontWeight: 700, fontSize: 15 }}>Navi</span>
      </div>
      <div
        style={{
          display: "flex",
          gap: 28,
          fontSize: 13,
          color: "rgba(0,0,0,0.4)",
          fontWeight: 500,
        }}
      >
        {["About", "Features", "Privacy", "GitHub", "Contact"].map((l) => (
          <a key={l} href="#" style={{ textDecoration: "none", color: "inherit" }}>
            {l}
          </a>
        ))}
      </div>
    </footer>
  );
}

/* ═══════════════════════════════════════════
   APP
   ═══════════════════════════════════════════ */
export default function App() {
  return (
    <div
      style={{
        fontFamily: "'Plus Jakarta Sans', system-ui, -apple-system, sans-serif",
        background: C.white,
        color: C.black,
        overflowX: "hidden",
        WebkitFontSmoothing: "antialiased",
      }}
    >
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700&display=swap');
        *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
        body { background: #fff; }
        ::-webkit-scrollbar { width: 6px; }
        ::-webkit-scrollbar-thumb { background: rgba(0,0,0,0.1); border-radius: 3px; }
      `}</style>
      <Nav />
      <Hero />
      <Problem />
      <MeetNavi />
      <HowItWorks />
      <DesignedForEveryone />
      <Adapts />
      <Comparison />
      <FinalCTA />
      <Footer />
    </div>
  );
}
