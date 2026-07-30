/**
 * NAVI ETHEREAL DESIGN SYSTEM
 * 
 * Complete design tokens, color palettes, gradients, shadows, and React Native style definitions.
 * Use this file as the central visual reference across Web and React Native implementations.
 */

export const NaviColors = {
  // Brand Palette
  primary: '#702DED',      // Ethereal Deep Purple / Violet
  secondary: '#1877F2',    // Electric Blue
  accent: '#CC94E7',       // Soft Lavender Rose
  
  // Background Neutrals
  background: '#F7F9FF',   // Ethereal Soft Light Blue/White
  cardBg: 'rgba(255, 255, 255, 0.75)',
  cardBorder: 'rgba(255, 255, 255, 0.6)',
  
  // Typography
  textPrimary: '#001D32',  // Deep Slate Navy
  textSecondary: '#5A6E85',// Medium Slate Muted
  textMuted: '#94A3B8',    // Light Neutral Slate
  
  // Accents & Badges
  glowPurple: 'rgba(112, 45, 237, 0.35)',
  glowBlue: 'rgba(24, 119, 242, 0.25)',
  glowPink: 'rgba(204, 148, 231, 0.3)',

  // Action Statuses
  success: '#10B981',
  error: '#EF4444',
  warning: '#F59E0B',
};

export const NaviGradients = {
  // Main Ethereal Bubble / Primary Button Gradient (Radial / Linear)
  etherealLinear: ['#CC94E7', '#702DED', '#1877F2'] as const,
  etherealLinearLocations: [0.0, 0.45, 1.0],
  
  // Background Mesh Gradients
  backgroundMeshRadials: [
    { color: 'rgba(24, 119, 242, 0.15)', pos: 'top-left' },
    { color: 'rgba(112, 45, 237, 0.15)', pos: 'top-right' },
    { color: 'rgba(204, 148, 231, 0.14)', pos: 'bottom-right' },
    { color: 'rgba(24, 119, 242, 0.12)', pos: 'bottom-left' },
  ]
};

export const NaviShadows = {
  etherealOrb: {
    shadowColor: '#702DED',
    shadowOpacity: 0.45,
    shadowRadius: 25,
    shadowOffset: { width: 0, height: 10 },
    elevation: 16,
  },
  cardGlass: {
    shadowColor: '#0058BC',
    shadowOpacity: 0.08,
    shadowRadius: 20,
    shadowOffset: { width: 0, height: 8 },
    elevation: 4,
  },
};

export const NaviPromptForAI = `
System Prompt to apply Navi Ethereal Design System to Mobile App:

"Please refactor the visual styling of my React Native / Expo components to match the exact 'Navi Ethereal' design system created in the web application:

1. Color Palette & Background:
   - Change the screen container background color to #F7F9FF. Add subtle radial background glow accents using rgba(112, 45, 237, 0.12) and rgba(24, 119, 242, 0.12).
   - Card containers must use translucent glassmorphism (#FFFFFF at 80% opacity) with a 1px border of rgba(255, 255, 255, 0.7) and soft subtle drop shadow (shadowColor: '#0058BC', shadowOpacity: 0.08, shadowRadius: 16).

2. Buttons & Gradients:
   - Replace standard primary buttons and floating mic bubble buttons with LinearGradient using colors: ['#CC94E7', '#702DED', '#1877F2'] with start={{ x: 0.2, y: 0.0 }} and end={{ x: 0.9, y: 1.0 }}.
   - Floating buttons/orbs should feature an ethereal glow behind them (backgroundColor: 'rgba(112, 45, 237, 0.3)', blur radius/elevation 15, shadowColor: '#702DED', shadowOpacity: 0.5, shadowRadius: 25).

3. Ethereal Orb / Bubble Animations:
   - Implement an organic floating bob animation (orbFloat translateY 0 to -12px, duration 3s) and morphing border radius (from 50% to organic 44%-56% sin wave).
   - Icon colors on gradient buttons should be bright pure white (#FFFFFF) with high contrast.

4. Typography & Icons:
   - Title text: #001D32 (Bold, clean letter-spacing).
   - Subtitles / Muted text: #5A6E85.
   - Primary Active Icon tint: #702DED."
`;
