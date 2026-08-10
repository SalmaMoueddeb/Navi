"""
Non-agentic page summary — one LLM call over already-extracted page content.

Used by agent_live.py to narrate what a live-browser session actually looked
at, since browser_use.Agent's own final_result() describes the action taken,
not the page's content.
"""

import logging
import os

from langchain_core.messages import HumanMessage, SystemMessage
from langchain_google_genai import ChatGoogleGenerativeAI

log = logging.getLogger("page_summarizer")


class PageSummarizerAgent:
    """Summarizes already-extracted page content via Gemini."""

    def __init__(self) -> None:
        api_key = os.environ.get("GEMINI_API_KEY")
        if not api_key:
            log.warning("GEMINI_API_KEY is not set. Summarizer will not work.")
            self._llm = None
        else:
            self._llm = ChatGoogleGenerativeAI(
                model="gemini-2.5-flash",
                api_key=api_key,
                temperature=0.3,
            )

    async def summarize_content(self, url: str, title: str, content: str) -> str:
        if not self._llm:
            return "Le résumé de page nécessite une clé GEMINI_API_KEY."

        if not content.strip():
            return f"Page : {title} ({url}) — la page semble vide ou son contenu n'a pas pu être extrait."

        prompt = f"""
Tu es un assistant Web expert en synthèse et en accessibilité.

Voici le contenu extrait d'une page Web :
- **Titre :** {title}
- **URL :** {url}
- **Contenu :**
{content[:8000]}

Rédige un résumé structuré et facile à lire avec les éléments suivants :
1. **L'objectif principal** de la page (en 1 phrase simple).
2. **Les 3 points clés** (sous forme de puces).
3. **Actions possibles** : qu'est-ce que l'utilisateur peut faire sur cette page ? (ex: acheter, s'inscrire, lire un article).

Utilise le Markdown et sois concis et direct.
"""

        try:
            response = self._llm.invoke(
                [
                    SystemMessage(content="Tu es un assistant utile et concis, expert en synthèse."),
                    HumanMessage(content=prompt),
                ]
            )
            return str(response.content)
        except Exception as exc:  # noqa: BLE001
            log.error("Error during summarization: %s", exc)
            return f"Une erreur est survenue lors du résumé : {exc}"
