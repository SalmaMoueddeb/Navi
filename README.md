# Navi

> AI that adapts technology to people—not people to technology.

[![License](https://img.shields.io/badge/License-Apache%202.0-blue.svg)](LICENSE)

## 🌍 Vision

Technology should adapt to everyone.

Millions of people still struggle to use websites because accessibility tools are often static, generic, or designed for predefined disability categories.

**Navi** changes that.

Instead of asking *"Which disability do you have?"*, Navi learns **how you interact** and continuously adapts your digital experience.

Every user gets a personalized accessibility profile that evolves over time.

---

## ✨ What Makes Navi Different

Unlike traditional accessibility solutions, Navi:

- 🧠 Learns from user interactions
- 🎯 Builds a personalized accessibility profile
- 🔄 Continuously adapts as users change
- 🌐 Works across websites
- 🤝 Assists everyone—not only people with disabilities

Accessibility becomes dynamic instead of static.

---

# Features

- 🎙️ Voice-powered navigation
- 🖱️ Intelligent interaction analysis
- 📝 AI-assisted form filling
- 🔍 Smart website navigation
- 📖 Simplified page explanations
- 🎨 Adaptive interface customization
- 💾 Personalized long-term accessibility profile
- ⚡ Real-time assistance

---

# Repository Structure

```
Navi/
│
├── apps/
│   ├── extension/     # Browser Extension
│   ├── web/           # Landing page & web platform
│   ├── mobile/        # Mobile application
│   └── watch/         # Smartwatch companion
│
├── packages/          # Shared libraries
├── workflows/         # AI workflows & automation
├── docs/              # Documentation
│
├── .env.example
├── package.json
└── README.md
```

---

# Tech Stack

- TypeScript
- React
- Browser Extensions API
- Node.js
- AI Agents
- Generative AI
- Expo (Mobile)
- Shared Monorepo Architecture

---

# Getting Started

Clone the repository:

```bash
git clone https://github.com/<your-org>/navi.git
cd navi
```

Install dependencies:

```bash
npm install
```

Create your environment file:

```bash
cp .env.example .env
```

Start the desired application:

```bash
# Extension
cd apps/extension

# Web
cd apps/web

# Mobile
cd apps/mobile
```

---

# Project Architecture

Navi is organized as a monorepo.

Each platform (Extension, Web, Mobile, Watch) lives inside the `apps/` directory while shared logic is stored in `packages/`.

This architecture allows every platform to reuse the same AI capabilities and personalization engine.



---

# License

This project is licensed under the Apache License 2.0.
See the LICENSE file for details.