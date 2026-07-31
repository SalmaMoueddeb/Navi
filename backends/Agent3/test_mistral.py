import os
from dotenv import load_dotenv
from mistralai.client import Mistral

# Charge le fichier .env
load_dotenv()

# Récupère la clé API
api_key = os.getenv("MISTRAL_API_KEY")

if not api_key:
    raise ValueError("La clé API est introuvable dans le fichier .env")

# Création du client Mistral
client = Mistral(api_key=api_key)

# Envoi d'un message
response = client.chat.complete(
    model="mistral-small-latest",
    messages=[
        {
            "role": "user",
            "content": "Réponds uniquement par : Bonjour, la connexion fonctionne."
        }
    ]
)

print(response.choices[0].message.content)