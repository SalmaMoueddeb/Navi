# Global Voice Activation and Consent

## Goal

Make voice behavior consistent throughout Navi:

- Navi does not speak unsolicited.
- Saying “Navi” or a supported similar wake phrase, or tapping any microphone, activates the voice entry flow.
- Navi asks for voice consent when no affirmative preference is saved.
- Consent is remembered across launches.
- A saved refusal does not permanently lock voice: the next wake phrase or microphone tap asks again.
- Six seconds of silence ends each user utterance.
- Voxtral handles non-secret speech when available; passwords remain on-device.

## Activation and Consent State

The voice service owns one persisted preference with three states:

- `unknown`: ask for consent.
- `accepted`: wake or microphone activation starts voice interaction directly.
- `declined`: remain silent during normal app use; wake or microphone activation asks again.

Wake phrases and microphone taps use the same activation method. This prevents individual screens from bypassing consent.

The consent prompt is itself the only speech allowed before acceptance:

> “Voulez-vous utiliser l’interaction vocale ? Dites oui ou non.”

An affirmative answer persists `accepted`. A negative answer persists `declined`, speaks a short acknowledgement, restores wake listening, and does not open a conversation.

## Interaction by Surface

### Welcome and onboarding

Automatic greeting speech is removed. Wake or microphone activation runs the shared consent flow. After acceptance, Navi asks what the user wants or routes a command included after the wake phrase.

### Login and signup

Wake or microphone activation runs shared consent first. Once accepted:

- Login asks for email, then password.
- Signup asks for name, email, then password.
- Voxtral handles consent, name, email, and confirmations.
- Password audio and text remain on-device and are never sent to Voxtral or server-side correction.

### Main application

Wake or microphone activation runs shared consent if required, then enters the existing turn-based conversation. Agent clarification questions can continue using voice while that accepted session is active.

When the session ends, Navi returns to wake-only standby.

## Silence Endpoint

All speech-recognition paths use six seconds of trailing silence as the end of an utterance:

- Expo speech recognition
- React Native Voice
- Voxtral recording
- Auth fields and confirmations
- Main conversation and composer microphone

Leading no-speech and hard recording timeouts remain separate safeguards. The unfinished-sentence extension must not extend trailing silence beyond six seconds.

## Engine Policy

Non-secret speech uses:

1. Voxtral when explicitly preferred and recording/backend are available.
2. Native speech recognition as fallback.
3. Voxtral as a last resort where currently supported.

Secrets use on-device recognition only. If on-device password recognition is unavailable, Navi asks the user to type the password instead of uploading password audio.

Wake detection remains local/native and recognizes the existing guarded variants of “Navi.” Broad phrases likely to cause accidental wakes, such as bare “écoute,” are removed from wake activation.

## Architecture

`NaviVoice` becomes the single coordinator for:

- persisted voice-consent state;
- wake/microphone activation;
- pre-consent prompt and answer;
- accepted session lifecycle;
- wake pause/resume;
- unified six-second endpoint timing.

UI components call the coordinator instead of independently calling raw dictation or conversation methods. Existing low-level methods remain internal building blocks.

## Error Handling

- Missing microphone permission: explain how to enable it without changing consent.
- Wake/STT unavailable: show the existing limited-voice notice and allow typed interaction.
- Voxtral/network failure: fall back to native recognition for non-secret speech.
- On-device password STT unavailable: require keyboard entry.
- Empty consent answer: retry once, then return silently to wake standby.
- Concurrent activation while busy: ignore the duplicate activation.

## Verification

Automated checks cover:

- wake variants and false-positive exclusions;
- consent transitions and persistence;
- wake and microphone paths sharing the same gate;
- no unsolicited welcome/auth speech;
- six-second endpoint values for every engine;
- Voxtral use for non-secrets;
- strict prevention of Voxtral/cloud fallback for passwords;
- wake restoration after consent refusal, cancellation, and completed sessions.

Device checks cover login, signup, onboarding, main conversation, microphone taps, app restart persistence, permission denial, offline fallback, and six-second pauses.
