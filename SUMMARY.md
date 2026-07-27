# Navi Assistant - Project Summary

## 📱 Project Overview

**Navi Assistant** is an AI-powered mobile accessibility assistant built with React Native and Expo. The app helps users with accessibility needs to navigate the web more easily through voice guidance, adaptive interfaces, OCR text recognition, and intelligent chatbot assistance.

---

## 🎯 Core Features

### 1. **AI Chatbot with Multimodal Support**
- **Text and Image Analysis**: Chat interface powered by Mistral AI's Pixtral model
- **Multi-turn Conversations**: Maintains conversation history with session management
- **Image Recognition**: Users can attach photos from camera or gallery for AI analysis
- **French Language**: Fully localized interface in French with emoji support
- **Voice Feedback**: Text-to-speech responses for accessibility

**Location**: `components/NaviIntakeScreen.js`, `services/NaviChatbotService.js`

### 2. **OCR Scanner**
- **Text Extraction**: Capture or select images to extract text (OCR ready for integration)
- **Camera Integration**: Live camera view with scan guide overlay
- **Gallery Support**: Import existing images for text recognition
- **Result Actions**: Copy, share, and adapt extracted text

**Location**: `app/(tabs)/explore.js`

### 3. **Accessible Web Browsing**
- **Custom WebView**: Clean browsing experience with DOM manipulation
- **Ad & Popup Blocking**: Automatically removes cookie banners, ads, modals, and overlays
- **Adaptive Interface**: Apply real-time visual adaptations to web content
- **Navigation Controls**: Back, forward, reload with URL display

**Location**: `components/NaviWebView.js`

### 4. **User Profiling & Struggle Detection**
- **Gesture Analysis**: Tracks pinch-zoom, tap-miss, rapid double-taps, scroll hesitation
- **Behavioral Monitoring**: Detects user struggles in real-time
- **Backend Reporting**: Sends profiling data for adaptive recommendations
- **Mid-session Adaptations**: Receives and applies accessibility improvements automatically

**Location**: `services/NaviProfilingService.js`

### 5. **Voice Assistant Integration**
- **Text-to-Speech**: Navi speaks contextual messages in French
- **Contextual Feedback**: Greetings, field focus prompts, auth success messages
- **Voice Control**: Floating microphone button for voice input (ready for speech recognition)
- **Toggle Control**: Enable/disable voice feedback

**Location**: `components/NaviVoice.js`, `components/NaviFloatingMic.js`

### 6. **Animated Mascot**
- **Glossy 3D Orb Design**: WebView-based mascot with multiple moods
- **Mood States**: idle, happy, thinking, encouraging, listening, love, sleep
- **Smooth Animations**: Breathing effect, pulsing glow, sparkles, orbit animations
- **Mini Version**: Lightweight SVG version for chat bubbles

**Location**: `components/NaviMascot.js`

### 7. **Authentication Flow**
- **Login & Registration**: Dual-mode authentication screen
- **Interactive Design**: Navi mascot reacts to user input with voice guidance
- **Social Login**: Placeholder support for Google and Apple authentication
- **Password Security**: Toggle password visibility

**Location**: `components/NaviAuthScreen.js`

### 8. **Onboarding Experience**
- **Welcome Screen**: Animated introduction to Navi with feature highlights
- **Voice Greeting**: Auto-play welcome message
- **Smooth Transitions**: Fade-in, slide-up animations with easing

**Location**: `components/NaviWelcomeScreen.js`

### 9. **User Profile & Settings**
- **Preference Management**: Text size, contrast, dark mode, language settings
- **App Settings**: Notifications, privacy, help, rating
- **Profile Display**: User info with edit capability
- **Logout**: Secure sign-out functionality

**Location**: `app/(tabs)/compte.js`

---

## 🏗️ Architecture

### **App Structure**
```
Navi/
├── app/
│   ├── _layout.js              # Root layout with welcome/auth flow
│   ├── (tabs)/                 # Tab-based navigation
│   │   ├── _layout.js          # Tab bar configuration
│   │   ├── index.tsx           # Navigation tab (WebView placeholder)
│   │   ├── navi.tsx            # AI Chatbot tab
│   │   ├── explore.js          # OCR Scanner tab
│   │   └── compte.js           # User Profile/Settings tab
│   └── modal.tsx               # Modal screen
│
├── components/
│   ├── NaviAuthScreen.js       # Authentication UI
│   ├── NaviIntakeScreen.js     # AI Chat interface
│   ├── NaviWelcomeScreen.js    # Onboarding
│   ├── NaviMascot.js           # Animated mascot
│   ├── NaviVoice.js            # TTS service
│   ├── NaviFloatingMic.js      # Voice input button
│   └── NaviWebView.js          # Accessible browser
│
├── services/
│   ├── NaviChatbotService.js   # AI chatbot API integration
│   └── NaviProfilingService.js # User behavior analytics
│
├── constants/
│   └── theme.ts                # Color and theme constants
│
└── hooks/
    ├── use-color-scheme.ts     # Theme detection
    └── use-theme-color.ts      # Dynamic theming
```

### **Navigation Flow**
1. **Welcome Screen** → Introduces Navi with voice greeting
2. **Auth Screen** → Login or Register with interactive guidance
3. **Main App** → Tab-based navigation with floating mic
   - **Navigation Tab**: Web browsing (placeholder)
   - **Navi Tab**: AI Chatbot with image support
   - **OCR Tab**: Text extraction from images
   - **Profile Tab**: Settings and preferences

---

## 🛠️ Technology Stack

### **Frontend Framework**
- **React Native**: `19.1.0` - Core mobile framework
- **Expo SDK**: `~54.0.35` - Managed React Native workflow
- **Expo Router**: `~6.0.24` - File-based navigation

### **UI & Design**
- **React Native Gesture Handler**: `~2.28.0` - Touch gesture management
- **React Native Reanimated**: `~4.1.1` - Smooth animations
- **Expo Linear Gradient**: `~15.0.8` - Gradient backgrounds
- **Expo Symbols**: `~1.0.8` - iOS SF Symbols support
- **@expo/vector-icons**: `^15.0.3` - Ionicons icon library
- **React Native SVG**: `15.12.1` - SVG rendering

### **Core Features**
- **React Native WebView**: `13.15.0` - In-app browser
- **Expo Camera**: `~17.0.10` - Camera access for OCR
- **Expo Image Picker**: `~17.0.11` - Photo selection
- **Expo Speech**: `~14.0.8` - Text-to-speech (TTS)

### **AI Integration**
- **Mistral AI API**: Pixtral Large model for multimodal chat
  - Text understanding
  - Image analysis
  - Multi-turn conversations

### **Navigation**
- **@react-navigation/native**: `^7.1.8`
- **@react-navigation/bottom-tabs**: `^7.4.0`
- **React Native Screens**: `~4.16.0`
- **React Native Safe Area Context**: `~5.6.0`

### **Development Tools**
- **TypeScript**: `~5.9.2` - Type safety
- **ESLint**: `^9.25.0` - Code linting
- **Expo Dev Client**: Development build support

---

## 🎨 Design System

### **Color Palette**
```javascript
Primary:   #8B5CF6 (Purple)
Secondary: #A78BFA (Light Purple)
Accent:    #EC4899 (Pink)
Success:   #22C55E (Green)
Error:     #EF4444 (Red)
Warning:   #F59E0B (Orange)

Neutrals:
  Dark:   #1E1B4B, #18181B, #3F3F46
  Gray:   #71717A, #A1A1AA, #D4D4D8
  Light:  #F4F4F5, #FAFAFF
```

### **Typography**
- **Headings**: 700 weight (bold)
- **Body**: 400-500 weight (regular-medium)
- **Captions**: 600 weight (semi-bold)

### **Animations**
- **Easing**: Cubic bezier, elastic, bounce effects
- **Durations**: 300-1000ms for UI transitions
- **Gestures**: Native gesture handlers for smooth interactions

---

## 🔌 API Integration

### **Mistral AI Chatbot**
```javascript
Endpoint: https://api.mistral.ai/v1/chat/completions
Model: pixtral-large-latest
Features:
  - System prompt for personality
  - Session management
  - Image analysis (base64)
  - Retry logic with timeout
  - Error handling
```

### **Backend Services (Planned)**
```javascript
// Chatbot API
POST /api/v1/chat
  - Multi-turn conversations
  - Clarifying questions
  - Intent detection

// Struggle Detection
POST /api/v1/struggle
  - Profiling events
  - Real-time adaptations
  - Accessibility recommendations
```

---

## 📊 Key Services

### **NaviChatbotService**
- Session-based conversation management
- Intent detection and clarification
- Retry logic with exponential backoff
- State change callbacks
- History tracking

### **NaviProfilingService**
- Gesture event recording (pinch, tap-miss, scroll)
- WebView interaction monitoring
- Periodic backend reporting (15s intervals)
- Struggle score calculation
- Adaptive instruction handling

### **NaviVoice**
- Singleton TTS service
- French language with custom pitch/rate
- Context-aware phrases (welcome, auth, chat responses)
- Enable/disable toggle
- Speaking state management

---

## 🚀 Current Status

### **Implemented ✅**
- Complete UI/UX design
- AI Chatbot with Mistral integration
- OCR scanner interface (ready for API)
- Voice assistant with TTS
- Authentication flow
- Onboarding experience
- User profile and settings
- Animated mascot system
- WebView with DOM cleaning
- Profiling service infrastructure
- Gesture detection framework

### **Ready for Integration 🔄**
- OCR API connection (Google Vision, Tesseract, etc.)
- Speech recognition (expo-speech-recognition in dev builds)
- Backend API for profiling and adaptations
- Social authentication (Google, Apple)
- WebView navigation tab implementation

### **Planned Features 🎯**
- Real-time web content adaptations
- Voice command navigation
- Offline mode support
- Multi-language support
- Advanced accessibility preferences
- Content summarization
- Reading mode

---

## 📱 Platform Support

- **iOS**: Full support with iOS-specific features (SF Symbols, safe areas)
- **Android**: Complete Android compatibility with adaptive icons
- **Web**: Configured for static output (limited functionality)

### **Minimum Requirements**
- iOS 13.0+
- Android 5.0+ (API level 21+)
- Expo Go for development testing
- EAS Build for production apps

---

## 🔐 Security & Privacy

- User authentication with secure password handling
- API key management (should be moved to backend)
- Permission requests for camera, gallery, microphone
- Privacy-focused profiling (anonymous data)
- HTTPS-only API communication

---

## 📦 Installation & Setup

```bash
# Install dependencies
npm install

# Start development server
npx expo start

# Run on Android
npm run android

# Run on iOS
npm run ios

# Run on web
npm run web
```

---

## 🎯 Target Audience

**Primary Users:**
- Visually impaired individuals
- People with motor difficulties
- Elderly users
- Users with dyslexia or reading difficulties
- Anyone seeking enhanced web accessibility

**Use Cases:**
- Accessible web browsing with adaptive interfaces
- Text extraction from documents and images
- Voice-guided navigation
- AI-powered assistance for daily tasks
- Simplified user interfaces

---

## 🌟 Unique Selling Points

1. **AI-Powered Personalization**: Learns user preferences and adapts automatically
2. **Multimodal Interaction**: Voice, touch, and visual feedback
3. **Real-time Adaptations**: Instant accessibility improvements as you browse
4. **Friendly Companion**: Navi mascot provides emotional connection and guidance
5. **Privacy-First**: Local processing where possible, minimal data collection
6. **French Localization**: Fully native French experience

---

## 📝 Notes

- **API Key Security**: Mistral API key is currently hardcoded and should be moved to secure backend
- **OCR Implementation**: Scanner UI is complete but needs OCR service integration
- **Speech Recognition**: Voice input requires native build (not available in Expo Go)
- **Backend Services**: Profiling and adaptation services need backend implementation
- **Testing**: Comprehensive testing needed for accessibility features

---

## 📄 License

Private project for educational/research purposes.

---

**Version**: 1.0.0  
**Last Updated**: 2025  
**Maintainer**: Navi Development Team
