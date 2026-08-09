import json
import os
from typing import Any, Dict, List, Optional

from dotenv import load_dotenv
from pydantic import ValidationError

from agent3_models import Agent3Output
from agent3_prompt import AGENT3_SYSTEM_PROMPT


load_dotenv()


def _make_mistral_client(api_key):
    """
    Client Mistral construit via le helper partagé (backends/mistral_client.py),
    qui est le seul endroit à savoir où le SDK range `Mistral`.

    `backends/` est sur sys.path quand l'app FastAPI charge ce module, mais pas
    quand Agent3/app.py est lancé seul — d'où l'ajout explicite.
    """
    import sys
    from pathlib import Path

    backends_dir = str(Path(__file__).resolve().parent.parent)
    if backends_dir not in sys.path:
        sys.path.insert(0, backends_dir)

    from mistral_client import make_client

    return make_client(api_key)


class Agent3:
    """
    Agent d’analyse conversationnelle de NAVI.

    L’Agent 3 cherche uniquement à comprendre l’interaction :

    - l’objectif de l’utilisateur ;
    - le résultat attendu ;
    - le résultat observé ;
    - les obstacles rencontrés ;
    - l’étape du blocage ;
    - l’état temporaire de l’utilisateur ;
    - les informations manquantes ;
    - les causes possibles ;
    - l’évolution de la conversation.

    Il ne propose aucune solution, aucune adaptation
    et aucune mise à jour de profil.
    """

    def __init__(
        self,
        model: str = "mistral-small-latest",
    ) -> None:
        """
        Initialise l’Agent 3 et le client Mistral.
        """

        # AGENT3_API_KEY when set, otherwise the shared MISTRAL_API_KEY. The
        # split is for per-agent attribution in logs and billing — it does not
        # raise the rate-limit ceiling, which is per workspace. See
        # `mistral_client.agent_key`.
        from mistral_client import agent_key

        api_key = agent_key("agent3")

        if not api_key:
            raise ValueError(
                "La variable MISTRAL_API_KEY est absente du fichier .env."
            )

        self.client = _make_mistral_client(api_key)
        self.model = model

    def analyze(
        self,
        current_message: str,
        conversation_history: Optional[List[Dict[str, str]]] = None,
        current_profile: Optional[Dict[str, Any]] = None,
        interaction_mode: str = "text",
        response_time_seconds: Optional[float] = None,
        session_duration_minutes: Optional[float] = None,
        previous_adaptations: Optional[List[str]] = None,
        previous_analyses: Optional[List[Dict[str, Any]]] = None,
    ) -> Agent3Output:
        """
        Analyse une nouvelle interaction utilisateur.

        Args:
            current_message:
                Dernier message envoyé par l’utilisateur.

            conversation_history:
                Historique récent de la conversation.

            current_profile:
                Paramètre conservé pour assurer la compatibilité
                avec le reste de l’application.

                Le profil n’est pas transmis au modèle, car l’Agent 3
                ne doit pas prendre de décision de profiling.

            interaction_mode:
                Mode d’interaction :
                "text", "voice", "mixed" ou "unknown".

            response_time_seconds:
                Temps mis par l’utilisateur pour répondre.

            session_duration_minutes:
                Durée de la session actuelle.

            previous_adaptations:
                Interventions ou adaptations appliquées précédemment.

                Elles peuvent uniquement servir à évaluer si une
                intervention précédente semble avoir aidé ou non.

            previous_analyses:
                Analyses précédentes produites par l’Agent 3.

                Elles permettent d’identifier une évolution,
                une clarification ou une résolution du problème.

        Returns:
            Une instance de Agent3Output validée par Pydantic.
        """

        if not isinstance(current_message, str):
            raise TypeError(
                "current_message doit être une chaîne de caractères."
            )

        current_message = current_message.strip()

        if not current_message:
            raise ValueError(
                "Le message utilisateur ne peut pas être vide."
            )

        input_data = {
            "current_message": current_message,
            "conversation_history": conversation_history or [],
            "interaction_metadata": {
                "interaction_mode": interaction_mode,
                "response_time_seconds": response_time_seconds,
                "session_duration_minutes": session_duration_minutes,
            },
            "previous_interventions": previous_adaptations or [],
            "previous_analyses": previous_analyses or [],
        }

        user_prompt = self._build_user_prompt(input_data)

        response = self.client.chat.complete(
            model=self.model,
            messages=[
                {
                    "role": "system",
                    "content": AGENT3_SYSTEM_PROMPT,
                },
                {
                    "role": "user",
                    "content": user_prompt,
                },
            ],
            response_format={
                "type": "json_object",
            },
            temperature=0.1,
        )

        if not response.choices:
            raise ValueError(
                "Mistral n’a renvoyé aucun choix de réponse."
            )

        raw_content = response.choices[0].message.content

        if not raw_content:
            raise ValueError(
                "Mistral a renvoyé une réponse vide."
            )

        return self._parse_and_validate(raw_content)

    def _build_user_prompt(
        self,
        input_data: Dict[str, Any],
    ) -> str:
        """
        Construit le message utilisateur envoyé à Mistral.

        Le schéma Pydantic complet est inclus afin de renforcer
        la conformité de la sortie JSON.
        """

        expected_schema = Agent3Output.model_json_schema()

        return f"""
Analyse l’interaction suivante pour l’Agent 4.

==================================================
DONNÉES DISPONIBLES
==================================================

{json.dumps(input_data, ensure_ascii=False, indent=2)}

==================================================
RÈGLES COMPLÉMENTAIRES
==================================================

- Analyse uniquement les informations réellement disponibles.
- N’invente ni difficulté, ni contexte, ni cause.
- Distingue les faits, les observations, les inférences et les hypothèses.
- Une faute isolée ne suffit pas à conclure à une difficulté d’expression.
- Un message court ne suffit pas à conclure à une difficulté.
- Un temps de réponse long isolé ne suffit pas à détecter de la fatigue.
- Une question ne suffit pas à détecter de la confusion.
- Une demande d’aide ne suffit pas à détecter de la frustration.
- Les états émotionnels détectés sont uniquement temporaires.
- Utilise les analyses précédentes uniquement pour étudier une évolution.
- Utilise les interventions précédentes uniquement pour évaluer leur résultat.
- Ne propose aucune solution.
- Ne propose aucune adaptation.
- Ne crée aucune préférence.
- Ne recommande aucune mise à jour de profil.
- Ne t’adresse jamais directement à l’utilisateur.
- Retourne uniquement un objet JSON valide.
- Respecte exactement le schéma Pydantic fourni.
- N’ajoute aucune clé absente du schéma.

==================================================
SCHÉMA JSON ATTENDU
==================================================

{json.dumps(expected_schema, ensure_ascii=False, indent=2)}
"""

    def _parse_and_validate(
        self,
        raw_content: str,
    ) -> Agent3Output:
        """
        Nettoie, convertit et valide la réponse de Mistral.

        Raises:
            ValueError:
                Si la réponse n’est pas un JSON valide ou si elle
                ne respecte pas le modèle Agent3Output.
        """

        cleaned_content = raw_content.strip()

        # Sécurité au cas où le modèle ajoute malgré tout
        # des balises Markdown autour du JSON.
        if cleaned_content.startswith("```json"):
            cleaned_content = cleaned_content[7:]

        elif cleaned_content.startswith("```"):
            cleaned_content = cleaned_content[3:]

        if cleaned_content.endswith("```"):
            cleaned_content = cleaned_content[:-3]

        cleaned_content = cleaned_content.strip()

        try:
            parsed_json = json.loads(cleaned_content)

        except json.JSONDecodeError as error:
            raise ValueError(
                "La réponse de Mistral n’est pas un JSON valide.\n\n"
                f"Réponse reçue :\n{raw_content}"
            ) from error

        try:
            return Agent3Output.model_validate(parsed_json)

        except ValidationError as error:
            raise ValueError(
                "Le JSON est valide, mais il ne respecte pas "
                "le schéma Agent3Output.\n\n"
                f"Erreurs Pydantic :\n{error}\n\n"
                "JSON reçu :\n"
                f"{json.dumps(parsed_json, ensure_ascii=False, indent=2)}"
            ) from error