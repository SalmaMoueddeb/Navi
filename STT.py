import os

from mistralai.client import Mistral

client = Mistral(api_key="tvoDYlVCHsjw0sBKCRXwjZYjQeWIyDWk")

audio_path = "output.mp3"  # Change to your audio file

with open(audio_path, "rb") as f:
    transcription = client.audio.transcriptions.complete(
        model="voxtral-mini-latest",
        file={
            "content": f,
            "file_name": os.path.basename(audio_path),
        },
        language="en",      # Optional
        diarize=False,      # Optional
    )

print("Transcription:")
print(transcription.text)

