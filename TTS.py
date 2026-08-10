import os
import base64

from mistralai.client import Mistral

client = Mistral(api_key="tvoDYlVCHsjw0sBKCRXwjZYjQeWIyDWk")

audio = client.audio.speech.complete(
    model="voxtral-mini-tts-2603",
    input="Oh, the whispers of dawn, soft as a sigh, painting the sky with hues of hope and light. The world stirs, alive with the promise of a new day, each moment a brushstroke on the canvas of life. Let's dance with the sun, embrace the warmth, and chase the dreams that flutter like butterflies in the breeze.",
    response_format="mp3",
    stream=False,
    voice_id="en_paul_sad",
)

# Save the audio to a file
with open("output.mp3", "wb") as f:
    f.write(base64.b64decode(audio.audio_data))
