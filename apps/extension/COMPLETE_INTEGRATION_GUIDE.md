# Guide d'Intégration Complète - Équivalent de last.py

Ce document explique comment adapter le fichier `backends/Agent8/last.py` (application Streamlit) vers l'extension web Chrome.

## 📋 Comparaison Architecturale

### `last.py` (Streamlit + browser_use)
```python
# Structure
- Streamlit UI (web app Python)
- Browser automation via Playwright (browser_use)
- Mistral Voxtral (STT + TTS)
- Firecrawl (search)
- Gemini Flash (LLM)
- Persistent browser profile
```

### Extension Web (React + Plasmo)
```typescript
// Structure
- React UI (Chrome extension)
- Browser automation via DOM injection (same tab)
- Mistral Voxtral (STT + TTS) via API
- Firecrawl (search) via backend
- Gemini Flash via backend API
- Chrome profile (user's browser)
```

---

## 🔄 Mapping des Composants

### 1. **Gestion de l'État**

#### `last.py` (Streamlit)
```python
# Session state Streamlit
if "messages" not in st.session_state:
    st.session_state.messages = []

st.session_state.messages.append({
    "role": "user",
    "content": prompt
})
```

#### Extension (React Hooks)
```typescript
// React state
const [turns, setTurns] = useState<ChatTurn[]>([])

// Append message
setTurns(prev => [...prev, { role: "user", text: prompt }])
```

### 2. **Browser Automation**

#### `last.py` (browser_use + Playwright)
```python
# Nouvel onglet Playwright
browser = Browser(config=BrowserConfig(
    headless=False,
    user_data_dir="browser_profile"
))
context = await browser.new_context()

# Agent automation
agent = Agent(
    task=instruction,
    llm=llm,
    browser_context=context,
    use_vision=True
)
history = await agent.run(max_steps=6)
```

#### Extension (DOM injection in current tab)
```typescript
// Pas de nouvel onglet - utilise l'onglet actif
const snapshot = await tabSnapshot()  // Capture DOM

// Execute action in same tab
const result = await tabExecute({
    type: 'click',
    ref: 'e1'
})

// Agent loop
const { turns, phase } = await runUserMessage(
    message,
    snapshot,
    (action) => tabExecute(action)
)
```

### 3. **Voice Input (STT)**

#### `last.py` (Mistral Client)
```python
class VoiceManager:
    def transcribe_audio(self, audio_bytes: bytes, filename: str) -> str:
        transcription = self.client.audio.transcriptions.complete(
            model="voxtral-mini-latest",
            file={"content": audio_bytes, "file_name": filename}
        )
        return transcription.text.strip()
```

#### Extension (API call)
```typescript
// lib/api.ts
export async function transcribeAudio(audioBlob: Blob): Promise<string> {
    const formData = new FormData()
    formData.append('audio', audioBlob, 'recording.webm')
    
    const response = await fetch(`${API_URL}/voice/transcribe`, {
        method: 'POST',
        body: formData
    })
    
    const data = await response.json()
    return data.text
}
```

### 4. **Voice Output (TTS)**

#### `last.py` (Mistral Client)
```python
def generate_speech(self, text: str, voice_id: str = "en_paul_sad") -> bytes | None:
    audio = self.client.audio.speech.complete(
        model="voxtral-mini-tts-2603",
        input=text,
        response_format="mp3"
    )
    return base64.b64decode(audio.audio_data)
```

#### Extension (API call)
```typescript
// lib/api.ts
export async function speakText(text: string): Promise<ArrayBuffer | null> {
    const response = await fetch(`${API_URL}/voice/speak`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, voice_id: 'en_paul_sad' })
    })
    
    if (!response.ok) return null
    return await response.arrayBuffer()
}
```

### 5. **Web Search**

#### `last.py` (Firecrawl Client)
```python
class SearchAgent:
    def __init__(self, api_key: str):
        self._client = Firecrawl(api_key=api_key)
    
    async def search(self, query: str, limit: int) -> str:
        results = await asyncio.to_thread(
            self._client.search, 
            query, 
            limit=limit
        )
        
        formatted = []
        for i, r in enumerate(results.web, start=1):
            formatted.append(f"[{i}] [{r.title}]({r.url})")
        return "\n".join(formatted)
```

#### Extension (Backend API)
```typescript
// lib/api.ts
export async function searchWeb(
    query: string, 
    limit: number = 5
): Promise<SearchResult[]> {
    const response = await fetch(`${API_URL}/search`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query, limit })
    })
    
    const data = await response.json()
    return data.results
}
```

---

## 🏗️ Fichiers Nécessaires

### Côté Extension (Frontend)

#### 1. `complete-integration.tsx` (UI principale)
```typescript
import { useState, useCallback, useRef } from "react"
import { transcribeAudio, speakText, searchWeb } from "~lib/api"
import { runUserMessage, confirmAndRun } from "~lib/agentLoop"
import { tabSnapshot, tabExecute } from "~lib/tabBridge"

function CompleteIntegration() {
    // State management
    const [turns, setTurns] = useState([])
    const [status, setStatus] = useState("idle")
    
    // Voice
    const [isRecording, setIsRecording] = useState(false)
    const [ttsMute, setTtsMute] = useState(false)
    
    // Browser status
    const [browserUrl, setBrowserUrl] = useState("N/A")
    const [browserTitle, setBrowserTitle] = useState("N/A")
    
    // Handle text/voice input
    async function handleUserInput(text: string, isVoice: boolean) {
        // ... (voir section suivante)
    }
    
    return (
        <div className="complete-demo">
            <Sidebar 
                url={browserUrl}
                title={browserTitle}
                onRecordStart={startRecording}
                onRecordStop={stopRecording}
                ttsMute={ttsMute}
                onTTSToggle={setTtsMute}
            />
            
            <ChatThread turns={turns} />
            
            <InputBar 
                onSubmit={(text) => handleUserInput(text, false)}
                disabled={status !== "idle"}
            />
        </div>
    )
}
```

#### 2. `lib/voice-manager.ts` (Voice handling)
```typescript
export class VoiceManager {
    private ttsMute: boolean = false
    
    async transcribeAudio(blob: Blob): Promise<string> {
        return await transcribeAudio(blob)
    }
    
    async generateSpeech(text: string): Promise<Blob | null> {
        if (this.ttsMute) return null
        
        // Clean markdown
        const clean = text
            .replace(/\*\*/g, "")
            .replace(/\*/g, "")
            .replace(/`/g, "")
        
        const buffer = await speakText(clean)
        if (!buffer) return null
        
        return new Blob([buffer], { type: "audio/mpeg" })
    }
    
    async playAudio(blob: Blob): Promise<void> {
        const url = URL.createObjectURL(blob)
        const audio = new Audio(url)
        
        return new Promise((resolve) => {
            audio.onended = () => {
                URL.revokeObjectURL(url)
                resolve()
            }
            audio.play()
        })
    }
}
```

#### 3. `lib/search-parser.ts` (Command parsing)
```typescript
const SEARCH_PATTERN = /^(search:|recherche:)\s*/i

export function parseSearchCommand(
    prompt: string
): { query: string; limit: number } | null {
    const match = prompt.trim().match(SEARCH_PATTERN)
    if (!match) return null
    
    const rest = prompt.slice(match[0].length).trim()
    if (!rest) return null
    
    // Format: "query | limit"
    if (rest.includes("|")) {
        const [query, limitStr] = rest.split("|").map(s => s.trim())
        const limit = parseInt(limitStr, 10) || 5
        return { query, limit: Math.max(1, limit) }
    }
    
    return { query: rest, limit: 5 }
}
```

### Côté Backend (Python API)

#### 1. `backends-extension/main.py` (endpoints)
```python
from fastapi import FastAPI, File, UploadFile
from mistralai.client import Mistral
from firecrawl import Firecrawl

app = FastAPI()

# Clients
mistral = Mistral(api_key=os.getenv("MISTRAL_API_KEY"))
firecrawl = Firecrawl(api_key=os.getenv("FIRECRAWL_API_KEY"))

@app.post("/voice/transcribe")
async def transcribe(audio: UploadFile):
    """STT via Mistral Voxtral"""
    content = await audio.read()
    transcription = mistral.audio.transcriptions.complete(
        model="voxtral-mini-latest",
        file={"content": content, "file_name": audio.filename}
    )
    return {"text": transcription.text}

@app.post("/voice/speak")
async def speak(request: dict):
    """TTS via Mistral Voxtral"""
    text = request.get("text")
    voice_id = request.get("voice_id", "en_paul_sad")
    
    audio = mistral.audio.speech.complete(
        model="voxtral-mini-tts-2603",
        input=text,
        voice_id=voice_id,
        response_format="mp3"
    )
    
    audio_bytes = base64.b64decode(audio.audio_data)
    return Response(content=audio_bytes, media_type="audio/mpeg")

@app.post("/search")
async def search(request: dict):
    """Web search via Firecrawl"""
    query = request.get("query")
    limit = request.get("limit", 5)
    
    results = firecrawl.search(query, limit=limit)
    
    return {
        "results": [
            {"title": r.title, "url": r.url, "snippet": r.description}
            for r in results.web
        ]
    }
```

---

## 🎯 Différences Clés

| Aspect | `last.py` | Extension |
|--------|-----------|-----------|
| **Browser** | Playwright (nouvel instance) | Current tab (DOM injection) |
| **UI Framework** | Streamlit | React + Plasmo |
| **Voice Processing** | Direct Mistral client | API calls to backend |
| **State Management** | `st.session_state` | React hooks |
| **Async** | `asyncio` + loop | Native async/await |
| **Browser Profile** | Custom dir | User's Chrome profile |
| **Vision** | Playwright screenshots | DOM snapshot |

---

## 📦 Dépendances

### Extension (package.json)
```json
{
  "dependencies": {
    "@plasmohq/storage": "^1.15.0",
    "plasmo": "^0.90.5",
    "react": "^18.3.1",
    "react-dom": "^18.3.1"
  }
}
```

### Backend (requirements.txt)
```txt
fastapi==0.115.0
uvicorn==0.32.0
mistralai==1.2.4
firecrawl-py==1.10.2
google-generativeai==0.8.3
python-multipart==0.0.12
```

---

## 🚀 Flux d'Exécution Complet

### Scenario: User parle "Cherche des MacBook sur Amazon"

#### 1. **Voice Input**
```
Extension: User holds mic button
→ MediaRecorder starts
→ User speaks
→ User releases button
→ MediaRecorder stops
→ audioBlob created
```

#### 2. **STT (Speech-to-Text)**
```
Extension: transcribeAudio(audioBlob)
→ POST /voice/transcribe
→ Backend: Mistral Voxtral STT
→ Returns: "cherche des MacBook sur Amazon"
→ Extension: displays transcript
```

#### 3. **Command Processing**
```
Extension: handleUserInput("cherche...")
→ Not a "search:" command
→ Classify as browser action
→ Agent loop starts
```

#### 4. **Browser Automation**
```
Extension: runUserMessage("cherche...")
→ tabSnapshot() captures current page
→ POST /browser/plan with DOM
→ Backend: Gemini analyzes task
→ Returns: [
    {type: "navigate", url: "amazon.fr"},
    {type: "type", ref: "searchBox", value: "MacBook"},
    {type: "click", ref: "searchButton"}
]
→ Extension: executes actions sequentially
```

#### 5. **TTS (Text-to-Speech)**
```
Extension: Final result ready
→ speakText("J'ai trouvé des MacBooks sur Amazon")
→ POST /voice/speak
→ Backend: Mistral Voxtral TTS
→ Returns: audio/mpeg
→ Extension: plays audio
```

---

## 🎨 UI Comparison

### `last.py` (Streamlit)
```
┌─────────────────────────────────────┐
│  📌 Statut du Navigateur            │
│  URL: https://google.com            │
│  Titre: Google                      │
│  ───────────────────────────────    │
│  🎙️ Entrée Vocale (STT)            │
│  [Audio Input Widget]               │
│  🔊 Activer TTS: [Toggle]           │
└─────────────────────────────────────┘

┌─────────────────────────────────────┐
│  🤖 Navi — Agent Vocal & Web        │
│  ───────────────────────────────    │
│  User: Cherche MacBook              │
│  Bot: ✅ Résultat: Navigation...    │
│  [Audio Player]                     │
│  ───────────────────────────────    │
│  [Chat Input]                       │
└─────────────────────────────────────┘
```

### Extension (Chrome Side Panel)
```
┌─────────────────────────────────────┐
│  ⚪ Navi                            │
│  ⚫ en ligne                        │
│  ───────────────────────────────    │
│  [Chat] [Voice] [Adapt] [Agent]    │
│  ───────────────────────────────    │
│  User: Cherche MacBook              │
│  Bot: ✅ Navigation vers Amazon     │
│  ───────────────────────────────    │
│  [Quick Actions]                    │
│  ───────────────────────────────    │
│  [Input] 🎙️ 📤                     │
└─────────────────────────────────────┘

Sidebar Status:
┌────────────────────┐
│ 📍 Browser Status  │
│ amazon.fr          │
│ Amazon.fr          │
│                    │
│ 🎙️ [Hold to Talk] │
│ 🔊 TTS: ON         │
└────────────────────┘
```

---

## ✅ Checklist d'Implémentation

### Phase 1: Core Features
- [ ] Voice Manager (STT + TTS)
- [ ] Search command parser
- [ ] Browser status display
- [ ] Chat history with audio
- [ ] Config management

### Phase 2: Backend API
- [ ] `/voice/transcribe` endpoint
- [ ] `/voice/speak` endpoint
- [ ] `/search` endpoint
- [ ] Mistral client setup
- [ ] Firecrawl client setup

### Phase 3: UI Polish
- [ ] Sidebar with status
- [ ] Audio playback UI
- [ ] Recording indicator
- [ ] TTS toggle
- [ ] Streaming responses

### Phase 4: Advanced
- [ ] Voice loop (continuous listening)
- [ ] Command history
- [ ] Search results formatting
- [ ] Error handling
- [ ] Offline fallback

---

## 🔧 Configuration

### Environment Variables

#### Backend (.env)
```bash
MISTRAL_API_KEY=your_mistral_key
FIRECRAWL_API_KEY=your_firecrawl_key
GEMINI_API_KEY=your_gemini_key
```

#### Extension (.env)
```bash
PLASMO_PUBLIC_NAVI_API_URL=http://127.0.0.1:8002
PLASMO_PUBLIC_SUPABASE_URL=your_supabase_url
PLASMO_PUBLIC_SUPABASE_ANON_KEY=your_supabase_key
```

---

## 🎯 Prochaines Étapes

1. **Implémenter VoiceManager** complet
2. **Ajouter endpoints** `/voice/*` au backend
3. **Créer composant** `CompleteIntegration.tsx`
4. **Tester STT/TTS** end-to-end
5. **Intégrer recherche** Firecrawl
6. **Polish UI** pour match last.py UX

---

**Document créé**: 2026-08-10  
**Basé sur**: `backends/Agent8/last.py`  
**Auteur**: Kiro AI
