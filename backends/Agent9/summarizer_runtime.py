import logging
import os
from langchain_google_genai import ChatGoogleGenerativeAI
from langchain_core.messages import SystemMessage, HumanMessage

log = logging.getLogger("summarizer_agent")

class PageSummarizerAgent:
    """
    Ported summarizer agent.
    Takes extracted content and generates a summary using an LLM.
    """

    def __init__(self):
        api_key = os.environ.get("GEMINI_API_KEY")
        if not api_key:
            log.warning("GEMINI_API_KEY is not set. Summarizer will not work.")
            self._llm = None
        else:
            self._llm = ChatGoogleGenerativeAI(
                model="gemini-2.5-flash",
                api_key=api_key,
                temperature=0.3
            )

    async def summarize_content(self, url: str, title: str, content: str) -> str:
        """
        Generates a summary based on extracted web content.
        """
        if not self._llm:
            return f"⚠️ Le résumé de page nécessite une clé GEMINI_API_KEY."

        if not content.strip():
            return f"📑 **Page :** [{title}]({url})\n\n⚠️ La page semble vide ou son contenu n'a pas pu être extrait."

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
            response = self._llm.invoke([
                SystemMessage(content="Tu es un assistant utile et concis, expert en synthèse."),
                HumanMessage(content=prompt)
            ])
            return response.content
        except Exception as exc:
            log.error(f"Error during summarization: {exc}")
            return f"⚠️ Une erreur est survenue lors du résumé : {exc}"
