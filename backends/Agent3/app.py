import time
from typing import Any, Dict, List

import streamlit as st

from agent3 import Agent3


# ==================================================
# TRANSCRIPTION AUDIO
# ==================================================

def transcribe_audio(audio_file) -> str:
    """
    Transcrit un enregistrement Streamlit avec Mistral Voxtral.
    """

    audio_bytes = audio_file.getvalue()

    if not audio_bytes:
        raise ValueError("L’enregistrement audio est vide.")

    transcription = (
        st.session_state.agent3.client.audio.transcriptions.complete(
            model="voxtral-mini-latest",
            file={
                "file_name": "voice_message.wav",
                "content": audio_bytes,
            },
            language="fr",
        )
    )

    transcription_text = getattr(transcription, "text", None)

    if not transcription_text:
        raise ValueError(
            "Mistral n’a retourné aucune transcription."
        )

    return transcription_text.strip()


# ==================================================
# FONCTIONS D’AFFICHAGE
# ==================================================

def display_confidence(value: Any) -> str:
    """
    Transforme un score de confiance en texte lisible.
    """

    if not isinstance(value, (int, float)):
        return "Non renseignée"

    return f"{round(value * 100)} %"


def display_optional_value(value: Any) -> str:
    """
    Affiche proprement les valeurs optionnelles.
    """

    if value is None or value == "":
        return "Non déterminé"

    return str(value)


def display_emotional_state(
    label: str,
    state: Dict[str, Any],
) -> None:
    """
    Affiche un état temporaire de l’utilisateur.
    """

    level = state.get("level", "unknown")
    confidence = state.get("confidence", 0.0)
    evidence = state.get("evidence")

    st.metric(
        label,
        level,
        help=(
            f"Confiance de l’analyse : "
            f"{display_confidence(confidence)}"
        ),
    )

    if evidence:
        st.caption(f"Preuve : {evidence}")


# ==================================================
# CONFIGURATION DE LA PAGE
# ==================================================

st.set_page_config(
    page_title="NAVI - Agent 3",
    page_icon="🧠",
    layout="wide",
)

st.title("NAVI — Agent 3")

st.caption(
    "Analyse factuelle de l’objectif, des obstacles, "
    "de l’état temporaire et de l’évolution de l’interaction."
)


# ==================================================
# INITIALISATION DE LA SESSION
# ==================================================

if "messages" not in st.session_state:
    st.session_state.messages: List[Dict[str, str]] = []

if "analyses" not in st.session_state:
    st.session_state.analyses: List[Dict[str, Any]] = []

if "session_start_time" not in st.session_state:
    st.session_state.session_start_time = time.time()

if "last_message_time" not in st.session_state:
    st.session_state.last_message_time = None

if "previous_adaptations" not in st.session_state:
    st.session_state.previous_adaptations: List[str] = []

if "agent3" not in st.session_state:
    try:
        st.session_state.agent3 = Agent3()

    except Exception as error:
        st.error(
            f"Impossible d’initialiser l’Agent 3 : {error}"
        )
        st.stop()

if "last_audio_id" not in st.session_state:
    st.session_state.last_audio_id = None

if "pending_message" not in st.session_state:
    st.session_state.pending_message = None

if "pending_interaction_mode" not in st.session_state:
    st.session_state.pending_interaction_mode = None


# ==================================================
# BARRE LATÉRALE
# ==================================================

with st.sidebar:
    st.header("Contexte de test")

    interaction_mode = st.selectbox(
        "Mode d’interaction",
        options=["text", "voice"],
        format_func=lambda value: (
            "Texte" if value == "text" else "Voix"
        ),
    )

    use_automatic_response_time = st.checkbox(
        "Calculer automatiquement le temps de réponse",
        value=True,
    )

    manual_response_time = st.number_input(
        "Temps de réponse manuel, en secondes",
        min_value=0.0,
        value=10.0,
        step=1.0,
        disabled=use_automatic_response_time,
    )

    st.subheader("Interventions précédentes")

    st.caption(
        "Ces informations servent uniquement à évaluer "
        "si une intervention précédente a aidé ou non."
    )

    previous_adaptations = st.multiselect(
        "Interventions déjà appliquées",
        options=[
            "spelling_tolerance",
            "sentence_reformulation",
            "information_structuring",
            "prompt_assistance",
            "simple_vocabulary",
            "text_simplification",
            "one_question_at_a_time",
            "closed_questions",
            "step_by_step_questions",
            "step_by_step_guidance",
            "task_simplification",
            "shorter_responses",
            "more_detailed_responses",
            "slower_pace",
            "faster_pace",
            "voice_suggestion",
            "text_suggestion",
            "repeat_or_rephrase",
            "pronunciation_tolerance",
            "allow_more_response_time",
            "reduce_cognitive_load",
            "frustration_support",
        ],
        default=st.session_state.previous_adaptations,
    )

    st.session_state.previous_adaptations = (
        previous_adaptations
    )

    st.divider()

    st.write(
        "**Messages analysés :**",
        len(st.session_state.messages),
    )

    st.write(
        "**Analyses produites :**",
        len(st.session_state.analyses),
    )

    if st.button(
        "Réinitialiser la session",
        use_container_width=True,
    ):
        st.session_state.messages = []
        st.session_state.analyses = []
        st.session_state.previous_adaptations = []
        st.session_state.session_start_time = time.time()
        st.session_state.last_message_time = None
        st.session_state.last_audio_id = None
        st.session_state.pending_message = None
        st.session_state.pending_interaction_mode = None

        st.rerun()


# ==================================================
# AFFICHAGE PRINCIPAL
# ==================================================

left_column, right_column = st.columns([1, 1])


# --------------------------------------------------
# COLONNE GAUCHE : CONVERSATION
# --------------------------------------------------

with left_column:
    st.subheader("Conversation utilisateur")

    if not st.session_state.messages:
        st.info(
            "Écris un message ou utilise le microphone "
            "pour lancer la première analyse."
        )

    for message in st.session_state.messages:
        with st.chat_message(message["role"]):
            st.write(message["content"])


# --------------------------------------------------
# COLONNE DROITE : ANALYSE
# --------------------------------------------------

with right_column:
    st.subheader("Dernière analyse de l’Agent 3")

    if not st.session_state.analyses:
        st.info("Aucune analyse pour le moment.")

    else:
        latest_analysis = st.session_state.analyses[-1]

        user_intent = latest_analysis.get(
            "user_intent",
            {},
        )

        problem_analysis = latest_analysis.get(
            "problem_analysis",
            {},
        )

        current_state = latest_analysis.get(
            "current_state",
            {},
        )

        communication_analysis = latest_analysis.get(
            "communication_analysis",
            {},
        )

        interaction_dynamics = latest_analysis.get(
          "interaction_dynamics",
          {
        "facilitating_factors": [],
        "hindering_factors": [],
          },
        )

        # ------------------------------------------
        # RÉSUMÉ AGENT 4
        # ------------------------------------------

        st.markdown("### Résumé pour l’Agent 4")

        st.info(
            latest_analysis.get(
                "summary_for_agent_4",
                "Aucun résumé disponible.",
            )
        )

        # ------------------------------------------
        # INTENTION
        # ------------------------------------------

        st.markdown("### Intention de l’utilisateur")

        st.write(
            "**Objectif principal :**",
            display_optional_value(
                user_intent.get("main_goal")
            ),
        )

        st.write(
            "**Résultat attendu :**",
            display_optional_value(
                user_intent.get("expected_result")
            ),
        )

        st.write(
            "**Contexte :**",
            display_optional_value(
                user_intent.get("context")
            ),
        )

        st.caption(
            "Confiance : "
            + display_confidence(
                user_intent.get("confidence")
            )
        )

        intent_evidence = user_intent.get(
            "evidence",
            [],
        )

        if intent_evidence:
            with st.expander(
                "Voir les preuves de l’intention"
            ):
                for evidence in intent_evidence:
                    st.write(f"- {evidence}")

        # ------------------------------------------
        # PROBLÈME PRINCIPAL
        # ------------------------------------------

        st.markdown("### Problème principal")

        problem_detected = problem_analysis.get(
            "problem_detected",
            False,
        )

        if problem_detected:
            st.error(
                problem_analysis.get(
                    "main_problem",
                    "Un problème a été détecté.",
                )
            )

        else:
            st.success(
                "Aucun obstacle observable dans ce message."
            )

        problem_col1, problem_col2 = st.columns(2)

        with problem_col1:
            st.metric(
                "Problème détecté",
                "Oui" if problem_detected else "Non",
            )

        with problem_col2:
            st.metric(
                "Étape du blocage",
                problem_analysis.get(
                    "blocking_stage",
                    "unknown",
                ),
            )

        st.write(
            "**Résultat attendu :**",
            display_optional_value(
                problem_analysis.get("expected_result")
            ),
        )

        st.write(
            "**Résultat observé :**",
            display_optional_value(
                problem_analysis.get("observed_result")
            ),
        )

        categories = problem_analysis.get(
            "problem_categories",
            [],
        )

        if categories:
            st.write("**Catégories détectées :**")

            for category in categories:
                st.code(category)

        st.caption(
            "Confiance de l’analyse : "
            + display_confidence(
                problem_analysis.get("confidence")
            )
        )

        # ------------------------------------------
        # OBSTACLES
        # ------------------------------------------

        st.markdown("### Obstacles identifiés")

        obstacles = latest_analysis.get(
            "obstacles",
            [],
        )

        if obstacles:
            for index, obstacle in enumerate(
                obstacles,
                start=1,
            ):
                with st.container(border=True):
                    st.markdown(
                        f"**Obstacle {index} — "
                        f"{obstacle.get('category', 'unknown')}**"
                    )

                    st.write(
                        obstacle.get(
                            "description",
                            "Description indisponible.",
                        )
                    )

                    st.write(
                        "**Étape :**",
                        obstacle.get(
                            "blocking_stage",
                            "unknown",
                        ),
                    )

                    st.write(
                        "**Preuve :**",
                        obstacle.get(
                            "evidence",
                            "Non renseignée",
                        ),
                    )

                    st.caption(
                        f"Type : "
                        f"{obstacle.get('evidence_type', 'unknown')} "
                        f"— Source : "
                        f"{obstacle.get('evidence_source', 'unknown')} "
                        f"— Confiance : "
                        f"{display_confidence(
                            obstacle.get('confidence')
                        )}"
                    )

        else:
            st.write("Aucun obstacle précis identifié.")

        # ------------------------------------------
        # ÉTAT TEMPORAIRE
        # ------------------------------------------

        st.markdown("### État temporaire")

        state_col1, state_col2 = st.columns(2)

        with state_col1:
            display_emotional_state(
                "Fatigue",
                current_state.get("fatigue", {}),
            )

            display_emotional_state(
                "Stress",
                current_state.get("stress", {}),
            )

            display_emotional_state(
                "Découragement",
                current_state.get(
                    "discouragement",
                    {},
                ),
            )

            display_emotional_state(
                "Confiance ressentie",
                current_state.get("confidence", {}),
            )

        with state_col2:
            display_emotional_state(
                "Frustration",
                current_state.get(
                    "frustration",
                    {},
                ),
            )

            display_emotional_state(
                "Confusion",
                current_state.get("confusion", {}),
            )

            display_emotional_state(
                "Satisfaction",
                current_state.get(
                    "satisfaction",
                    {},
                ),
            )

        # ------------------------------------------
        # COMMUNICATION
        # ------------------------------------------

        st.markdown("### Analyse de la communication")

        st.write(
            "**Clarté générale :**",
            communication_analysis.get(
                "clarity",
                "unknown",
            ),
        )

        st.caption(
            "Confiance : "
            + display_confidence(
                communication_analysis.get("confidence")
            )
        )

        communication_observations = (
            communication_analysis.get(
                "observations",
                [],
            )
        )

        if communication_observations:
            for observation in communication_observations:
                with st.container(border=True):
                    st.write(
                        observation.get(
                            "observation",
                            "Observation non renseignée.",
                        )
                    )

                    st.caption(
                        f"Preuve : "
                        f"{observation.get('evidence', 'Non renseignée')} "
                        f"— Type : "
                        f"{observation.get('evidence_type', 'unknown')} "
                        f"— Confiance : "
                        f"{display_confidence(
                            observation.get('confidence')
                        )}"
                    )

        else:
            st.write(
                "Aucune observation particulière "
                "sur la communication."
            )

        st.markdown("### Interaction dynamics")
        st.json(interaction_dynamics)

        # ------------------------------------------
        # INFORMATIONS MANQUANTES
        # ------------------------------------------

        st.markdown("### Informations manquantes")

        missing_information = latest_analysis.get(
            "missing_information",
            [],
        )

        if missing_information:
            for item in missing_information:
                with st.container(border=True):
                    st.write(
                        f"**{item.get('information', 'Information')}**"
                    )

                    st.write(
                        item.get(
                            "reason",
                            "Raison non renseignée.",
                        )
                    )

                    st.caption(
                        "Importance : "
                        + item.get("importance", "unknown")
                    )

        else:
            st.write(
                "Aucune information manquante essentielle."
            )

        # ------------------------------------------
        # CAUSES POSSIBLES
        # ------------------------------------------

        st.markdown("### Causes possibles")

        possible_causes = latest_analysis.get(
            "possible_causes",
            [],
        )

        if possible_causes:
            for cause in possible_causes:
                with st.container(border=True):
                    st.write(
                        f"**{cause.get('cause', 'Cause possible')}**"
                    )

                    st.write(
                        cause.get(
                            "justification",
                            "Justification non renseignée.",
                        )
                    )

                    evidence = cause.get("evidence")

                    if evidence:
                        st.caption(f"Preuve : {evidence}")

                    st.caption(
                        "Confiance hypothétique : "
                        + display_confidence(
                            cause.get("confidence")
                        )
                    )

        else:
            st.write(
                "Aucune cause sérieuse ne peut être formulée."
            )

        # ------------------------------------------
        # ÉVOLUTION
        # ------------------------------------------

        st.markdown("### Évolution de la conversation")

        conversation_evolution = latest_analysis.get(
            "conversation_evolution",
            [],
        )

        if conversation_evolution:
            for evolution in conversation_evolution:
                with st.container(border=True):
                    st.write(
                        f"**{evolution.get(
                            'evolution_type',
                            'Évolution'
                        )}**"
                    )

                    previous_understanding = evolution.get(
                        "previous_understanding"
                    )

                    if previous_understanding:
                        st.write(
                            "**Compréhension précédente :**",
                            previous_understanding,
                        )

                    st.write(
                        "**Compréhension actuelle :**",
                        evolution.get(
                            "current_understanding",
                            "Non renseignée",
                        ),
                    )

                    st.write(
                        "**Preuve :**",
                        evolution.get(
                            "evidence",
                            "Non renseignée",
                        ),
                    )

                    st.caption(
                        "Confiance : "
                        + display_confidence(
                            evolution.get("confidence")
                        )
                    )

        else:
            st.write(
                "Aucune évolution comparable détectée."
            )

        # ------------------------------------------
        # INTERVENTION PRÉCÉDENTE
        # ------------------------------------------

        st.markdown(
            "### Évaluation de l’intervention précédente"
        )

        intervention_assessment = latest_analysis.get(
            "previous_intervention_assessment",
            {},
        )

        intervention_present = (
            intervention_assessment.get(
                "intervention_present",
                False,
            )
        )

        if intervention_present:
            st.write(
                "**Résultat :**",
                intervention_assessment.get(
                    "result",
                    "unknown",
                ),
            )

            description = intervention_assessment.get(
                "description"
            )

            if description:
                st.write(description)

            evidence = intervention_assessment.get(
                "evidence"
            )

            if evidence:
                st.caption(f"Preuve : {evidence}")

            st.caption(
                "Confiance : "
                + display_confidence(
                    intervention_assessment.get(
                        "confidence"
                    )
                )
            )

        else:
            st.write(
                "Aucune intervention précédente "
                "ne peut être évaluée."
            )

        # ------------------------------------------
        # INCERTITUDES
        # ------------------------------------------

        st.markdown("### Incertitudes restantes")

        uncertainties = latest_analysis.get(
            "uncertainties",
            [],
        )

        if uncertainties:
            for uncertainty in uncertainties:
                st.write(f"- {uncertainty}")

        else:
            st.write(
                "Aucune incertitude supplémentaire signalée."
            )

        # ------------------------------------------
        # JSON
        # ------------------------------------------

        with st.expander("Voir le JSON complet"):
            st.json(
                latest_analysis,
                expanded=False,
            )


# ==================================================
# SAISIE DU MESSAGE
# ==================================================

current_message = None
current_interaction_mode = interaction_mode


# --------------------------------------------------
# MODE TEXTE
# --------------------------------------------------

if interaction_mode == "text":
    current_message = st.chat_input(
        "Écris le nouveau message de l’utilisateur..."
    )

    current_interaction_mode = "text"


# --------------------------------------------------
# MODE VOCAL
# --------------------------------------------------

elif interaction_mode == "voice":
    st.markdown("### Message vocal")

    st.caption(
        "Appuie sur le micro, parle, puis arrête "
        "l’enregistrement. Le message sera automatiquement "
        "transcrit et analysé."
    )

    audio_message = st.audio_input(
        "Parler à NAVI",
        sample_rate=16000,
        key="voice_recorder",
    )

    if audio_message is not None:
        audio_bytes = audio_message.getvalue()

        # Empêche le traitement répété du même audio.
        audio_id = hash(audio_bytes)

        if audio_id != st.session_state.last_audio_id:
            st.session_state.last_audio_id = audio_id

            with st.spinner(
                "Transcription du message vocal..."
            ):
                try:
                    transcribed_text = transcribe_audio(
                        audio_message
                    )

                    st.session_state.pending_message = (
                        transcribed_text
                    )

                    st.session_state.pending_interaction_mode = (
                        "voice"
                    )

                    st.success(
                        f"Transcription : {transcribed_text}"
                    )

                except Exception as error:
                    st.error(
                        "La transcription audio a échoué."
                    )
                    st.exception(error)


# ==================================================
# RÉCUPÉRATION DU MESSAGE VOCAL EN ATTENTE
# ==================================================

if st.session_state.pending_message:
    current_message = st.session_state.pending_message

    current_interaction_mode = (
        st.session_state.pending_interaction_mode
        or "voice"
    )

    # Le message est retiré de l’attente pour éviter
    # une seconde analyse au prochain rerun.
    st.session_state.pending_message = None
    st.session_state.pending_interaction_mode = None


# ==================================================
# ANALYSE DU MESSAGE
# ==================================================

if current_message:
    current_time = time.time()

    # ----------------------------------------------
    # TEMPS DE RÉPONSE
    # ----------------------------------------------

    if use_automatic_response_time:
        if st.session_state.last_message_time is None:
            response_time_seconds = None

        else:
            response_time_seconds = round(
                current_time
                - st.session_state.last_message_time,
                2,
            )

    else:
        response_time_seconds = manual_response_time

    # ----------------------------------------------
    # DURÉE DE SESSION
    # ----------------------------------------------

    session_duration_minutes = round(
        (
            current_time
            - st.session_state.session_start_time
        )
        / 60,
        2,
    )

    # L’historique est récupéré avant d’ajouter
    # le nouveau message.
    conversation_history = (
        st.session_state.messages.copy()
    )

    st.session_state.messages.append(
        {
            "role": "user",
            "content": current_message,
        }
    )

    with st.spinner(
        "L’Agent 3 analyse l’interaction..."
    ):
        try:
            result = st.session_state.agent3.analyze(
                current_message=current_message,
                conversation_history=conversation_history,

                # Le paramètre est conservé dans agent3.py
                # pour la compatibilité, mais le profil
                # n’est plus utilisé par l’Agent 3.
                current_profile=None,

                interaction_mode=current_interaction_mode,

                response_time_seconds=(
                    response_time_seconds
                ),

                session_duration_minutes=(
                    session_duration_minutes
                ),

                previous_adaptations=(
                    st.session_state.previous_adaptations
                ),

                previous_analyses=(
                    st.session_state.analyses[-5:]
                ),
            )

            analysis_dict = result.model_dump()

            st.session_state.analyses.append(
                analysis_dict
            )

            st.session_state.last_message_time = (
                current_time
            )

            st.rerun()

        except Exception as error:
            st.error("L’analyse a échoué.")
            st.exception(error)