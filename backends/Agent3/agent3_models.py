from typing import List, Literal, Optional, get_args

from pydantic import BaseModel, ConfigDict, Field, field_validator

# Plafond de confiance d'une cause NON VÉRIFIÉE (voir PossibleCause).
# Énoncé aussi dans agent3_prompt.py ; appliqué ici, parce qu'un modèle peut
# ignorer une consigne et ne peut pas ignorer un validateur.
MAX_UNVERIFIED_CAUSE_CONFIDENCE = 0.74

# Valeurs acceptées pour BlockingStage, dérivées du Literal plus bas afin que la
# liste ne puisse pas diverger de lui.
_BLOCKING_STAGE_VALUES: frozenset = frozenset()


def _coerce_blocking_stage(value):
    """
    Une étape de blocage non reconnue devient « unknown » au lieu de tout casser.

    OBSERVÉ EN PRODUCTION : le modèle a écrit `blocking_stage:
    "action_impossible"` — une valeur de ProblemCategory placée dans le champ
    d'à côté. Les deux énumérations se ressemblent, l'une décrit CE QUI bloque
    et l'autre OÙ ça bloque, et le modèle les confond.

    Pydantic rejetait, `_analyse_conversation` avalait l'exception, et une
    analyse complète et par ailleurs juste (l'intention, les obstacles, la
    frustration détectée, le résumé pour l'Agent 4) était jetée à cause d'un mot
    mal rangé.

    « unknown » EXISTE DÉJÀ dans l'énumération, précisément pour dire « on ne
    sait pas où ça bloque ». Y ramener une valeur incomprise, c'est dire la
    vérité : on ignore l'étape. Jeter l'analyse entière ferait perdre aussi tout
    ce que le modèle avait correctement identifié.
    """
    if isinstance(value, str) and value not in _BLOCKING_STAGE_VALUES:
        return "unknown"
    return value


# ==================================================
# CONFIGURATION COMMUNE
# ==================================================

class StrictBaseModel(BaseModel):
    """
    Modèle de base commun.

    extra="forbid" empêche l'Agent 3 d'inventer des clés
    qui ne sont pas prévues dans le JSON.
    """

    model_config = ConfigDict(extra="forbid")


# ==================================================
# 1. TYPES ET VALEURS AUTORISÉES
# ==================================================

EvidenceType = Literal[
    "explicit",
    "observable",
    "inferred",
    "hypothetical",
]

EvidenceSource = Literal[
    "current_message",
    "conversation_history",
    "interaction_metadata",
    "previous_analysis",
]

BlockingStage = Literal[
    "before_task",
    "goal_understanding",
    "instruction_understanding",
    "first_action",
    "during_step",
    "next_step",
    "validation",
    "after_validation",
    "final_result",
    "unknown",
    "no_blockage",
]

# Renseigné ici, une fois le Literal défini, pour que _coerce_blocking_stage
# n'ait pas sa propre copie de la liste.
_BLOCKING_STAGE_VALUES = frozenset(get_args(BlockingStage))

ProblemCategory = Literal[
    # Compréhension
    "goal_not_understood",
    "word_or_vocabulary_not_understood",
    "instruction_not_understood",
    "procedure_not_understood",
    "ambiguous_information",
    "contradictory_information",
    "information_overload",
    "missing_information",

    # Action
    "first_action_unknown",
    "next_action_unknown",
    "requested_action_not_understood",
    "action_impossible",
    "fear_of_making_mistake",

    # Navigation et interface
    "element_not_found",
    "button_not_found",
    "page_not_found",
    "navigation_path_unknown",
    "unclear_interface",
    "blocking_popup_or_window",

    # Saisie et expression
    "difficulty_expressing_need",
    "disorganized_information",
    "input_difficulty",
    "difficulty_filling_field",
    "expected_format_not_understood",
    "required_information_unknown",

    # Problème technique
    "technical_error",
    "unresponsive_feature",
    "loading_blocked",
    "file_rejected",
    "unexpected_result",
    "unknown_technical_cause",

    # Voix et communication orale
    "possible_transcription_error",
    "incomplete_spoken_sentence",
    "significant_hesitation",
    "ambiguous_spoken_request",
    "spoken_formulation_difficulty",

    # Blocage non localisé
    "problem_not_identifiable",
    "insufficient_information",
]

EmotionalLevel = Literal[
    "none",
    "low",
    "medium",
    "high",
    "unknown",
]

CommunicationClarity = Literal[
    "clear",
    "partially_clear",
    "ambiguous",
    "unclear",
]

EvolutionType = Literal[
    "new_problem",
    "problem_clarification",
    "confirmation",
    "worsening",
    "improvement",
    "partial_resolution",
    "resolution",
    "contradiction",
    "problem_change",
    "no_change",
]

InterventionResult = Literal[
    "helpful",
    "partially_helpful",
    "not_helpful",
    "increased_confusion",
    "explicitly_validated",
    "explicitly_rejected",
    "unknown",
]


# ==================================================
# 2. INTENTION DE L’UTILISATEUR
# ==================================================

class UserIntent(StrictBaseModel):
    main_goal: Optional[str] = Field(
    default=None,
    description=(
        "Ce que l'utilisateur cherche à accomplir. "
        "Ne jamais inventer la nature de la tâche. "
        "Null si l'objectif principal n'est pas identifiable."
    )
    )

    expected_result: Optional[str] = Field(
        default=None,
        description=(
            "Résultat que l'utilisateur souhaite obtenir. "
            "Null si le résultat attendu n'est pas identifiable."
        )
    )

    context: Optional[str] = Field(
        default=None,
        description=(
            "Contexte explicitement connu de la tâche. "
            "Null si aucun contexte précis n'est fourni."
        )
    )

    evidence: List[str] = Field(
        default_factory=list,
        description=(
            "Extraits ou informations justifiant l'analyse de l'intention."
        )
    )

    confidence: float = Field(
        ge=0.0,
        le=1.0,
        description="Niveau de confiance dans l'intention identifiée."
    )


# ==================================================
# 3. ANALYSE PRINCIPALE DU PROBLÈME
# ==================================================

class ProblemAnalysis(StrictBaseModel):
    problem_detected: bool = Field(
        description=(
            "True uniquement si un obstacle ou un problème est observable."
        )
    )

    main_problem: Optional[str] = Field(
        default=None,
        description=(
            "Description précise du problème principal. "
            "Null si aucun problème n'est observable."
        )
    )

    blocking_stage: BlockingStage = Field(
        description="Étape précise à laquelle le blocage se produit."
    )

    _fix_stage = field_validator("blocking_stage", mode="before")(_coerce_blocking_stage)

    expected_result: Optional[str] = Field(
        default=None,
        description="Ce que l'utilisateur voulait obtenir."
    )

    observed_result: Optional[str] = Field(
        default=None,
        description=(
            "Ce qui s'est réellement produit selon le message "
            "ou l'historique."
        )
    )

    problem_categories: List[ProblemCategory] = Field(
        default_factory=list,
        description=(
            "Catégories précises correspondant au problème observé."
        )
    )

    confidence: float = Field(
        ge=0.0,
        le=1.0,
        description="Confiance globale dans l'analyse du problème."
    )


# ==================================================
# 4. OBSTACLES PRÉCIS
# ==================================================

class Obstacle(StrictBaseModel):
    category: ProblemCategory = Field(
        description="Catégorie précise de l'obstacle."
    )

    description: str = Field(
        description=(
            "Description concrète de ce que l'utilisateur "
            "ne comprend pas ou n'arrive pas à faire."
        )
    )

    blocking_stage: BlockingStage = Field(
        description="Étape à laquelle cet obstacle intervient."
    )

    _fix_stage = field_validator("blocking_stage", mode="before")(_coerce_blocking_stage)

    evidence: str = Field(
        description=(
            "Preuve exacte issue du message, de l'historique "
            "ou des métadonnées."
        )
    )

    evidence_type: EvidenceType = Field(
        description=(
            "Indique si l'obstacle est explicite, observable, "
            "inféré ou hypothétique."
        )
    )

    evidence_source: EvidenceSource = Field(
        description="Source de la preuve."
    )

    confidence: float = Field(
        ge=0.0,
        le=1.0,
        description="Niveau de confiance concernant cet obstacle."
    )


# ==================================================
# 5. ÉTAT TEMPORAIRE DE L’UTILISATEUR
# ==================================================

class EmotionalState(StrictBaseModel):
    level: EmotionalLevel = Field(
        default="unknown",
        description="Niveau actuel de l'état émotionnel."
    )

    evidence: Optional[str] = Field(
        default=None,
        description=(
            "Preuve justifiant cet état. Null si aucune preuve existe."
        )
    )

    evidence_type: Literal[
        "explicit",
        "observable",
        "inferred",
        "unknown",
    ] = Field(
        default="unknown",
        description="Nature de la détection de cet état."
    )

    confidence: float = Field(
        default=0.0,
        ge=0.0,
        le=1.0,
        description="Niveau de confiance concernant cet état."
    )


class CurrentState(StrictBaseModel):
    fatigue: EmotionalState = Field(
        default_factory=EmotionalState
    )

    frustration: EmotionalState = Field(
        default_factory=EmotionalState
    )

    stress: EmotionalState = Field(
        default_factory=EmotionalState
    )

    confusion: EmotionalState = Field(
        default_factory=EmotionalState
    )

    discouragement: EmotionalState = Field(
        default_factory=EmotionalState
    )

    satisfaction: EmotionalState = Field(
        default_factory=EmotionalState
    )

    confidence: EmotionalState = Field(
        default_factory=EmotionalState,
        description=(
            "Niveau de confiance ressenti par l'utilisateur, "
            "et non le score de confiance de l'analyse."
        )
    )


# ==================================================
# 6. ANALYSE DE LA COMMUNICATION
# ==================================================

class CommunicationObservation(StrictBaseModel):
    observation: str = Field(
        description=(
            "Observation factuelle sur la manière dont "
            "l'utilisateur communique."
        )
    )

    evidence: str = Field(
        description="Élément précis justifiant cette observation."
    )

    evidence_type: EvidenceType = Field(
        description="Nature de l'observation."
    )

    confidence: float = Field(
        ge=0.0,
        le=1.0,
        description="Niveau de confiance dans cette observation."
    )


class CommunicationAnalysis(StrictBaseModel):
    clarity: CommunicationClarity = Field(
        description="Clarté générale du message."
    )

    observations: List[CommunicationObservation] = Field(
        default_factory=list,
        description=(
            "Observations factuelles sur la formulation du message."
        )
    )

    confidence: float = Field(
        ge=0.0,
        le=1.0,
        description="Confiance globale dans l'analyse de la communication."
    )


# ==================================================
# 7. INFORMATIONS MANQUANTES
# ==================================================

class MissingInformation(StrictBaseModel):
    information: str = Field(
        description=(
            "Information manquante nécessaire pour comprendre "
            "plus précisément le problème."
        )
    )

    reason: str = Field(
        description=(
            "Pourquoi cette information est nécessaire à l'analyse."
        )
    )

    importance: Literal[
        "low",
        "medium",
        "high",
    ] = Field(
        description=(
            "Importance de cette information pour comprendre le blocage."
        )
    )


# ==================================================
# 8. CAUSES POSSIBLES
# ==================================================

class PossibleCause(StrictBaseModel):
    cause: str = Field(
        description=(
            "Cause possible du problème. "
            "Elle ne doit jamais être présentée comme certaine."
        )
    )

    justification: str = Field(
        description=(
            "Éléments permettant d'envisager cette hypothèse."
        )
    )

    evidence: Optional[str] = Field(
        default=None,
        description=(
            "Preuve associée à cette hypothèse. "
            "Null si elle repose seulement sur le contexte."
        )
    )

    confidence: float = Field(
        ge=0.0,
        le=1.0,
        description=(
            "Confiance concernant cette hypothèse. "
            "Une cause non vérifiée ne doit pas dépasser 0.74 : "
            "toute valeur supérieure est ramenée à 0.74."
        )
    )

    @field_validator("confidence", mode="before")
    @classmethod
    def _cap_unverified_confidence(cls, value):
        """
        Le plafond est une RÈGLE, pas un test d'entrée.

        `le=0.74` rejetait la valeur, et comme `_analyse_conversation` avale
        l'exception, une seule confiance trop haute faisait perdre TOUTE
        l'analyse — chaque tour, en silence. Observé en production : le modèle
        renvoyait 0.98 sur `possible_causes[0]`, et l'intégralité d'un
        Agent3Output par ailleurs valide (intention, obstacles, état, résumé
        pour l'Agent 4) partait à la poubelle.

        Le prompt énonce déjà la règle à trois endroits (agent3_prompt.py:814,
        1159, 1172) et le modèle passe outre quand même. Une règle qu'on ne peut
        pas obtenir par la persuasion doit être appliquée par le code.

        Ce que la règle veut dire : une hypothèse non vérifiée ne doit pas
        s'annoncer comme une certitude. Ramener 0.98 à 0.74 EST cette règle
        appliquée. Jeter l'analyse entière ne l'est pas — c'est en faire payer
        le prix à l'Agent 4, qui perd la seule trace de ce que l'utilisateur
        vivait à ce moment-là.
        """
        try:
            numeric = float(value)
        except (TypeError, ValueError):
            return value  # Laisse Pydantic produire l'erreur de type habituelle.
        return min(numeric, MAX_UNVERIFIED_CAUSE_CONFIDENCE)


# ==================================================
# 9. ÉVOLUTION DANS LA CONVERSATION
# ==================================================

class ConversationEvolution(StrictBaseModel):
    evolution_type: EvolutionType = Field(
        description="Type d'évolution observée."
    )

    previous_understanding: Optional[str] = Field(
        default=None,
        description=(
            "Compréhension précédente du problème. "
            "Null si aucune analyse précédente n'existe."
        )
    )

    current_understanding: str = Field(
        description="Compréhension actuelle du problème."
    )

    evidence: str = Field(
        description=(
            "Élément permettant de comparer la situation actuelle "
            "à la situation précédente."
        )
    )

    confidence: float = Field(
        ge=0.0,
        le=1.0,
        description="Niveau de confiance dans l'évolution observée."
    )


# ==================================================
# 10. RÉSULTAT DES INTERVENTIONS PRÉCÉDENTES
# ==================================================

class PreviousInterventionAssessment(StrictBaseModel):
    intervention_present: bool = Field(
        description=(
            "Indique si une intervention ou adaptation précédente "
            "peut être évaluée."
        )
    )

    result: InterventionResult = Field(
        description=(
            "Résultat observable de l'intervention précédente."
        )
    )

    description: Optional[str] = Field(
        default=None,
        description=(
            "Description de la réaction de l'utilisateur "
            "à l'intervention précédente."
        )
    )

    evidence: Optional[str] = Field(
        default=None,
        description=(
            "Preuve montrant que l'intervention a aidé, échoué "
            "ou produit un résultat inconnu."
        )
    )

    confidence: float = Field(
        ge=0.0,
        le=1.0,
        description="Confiance dans l'évaluation de l'intervention."
    )


# ==================================================
# 11. SORTIE COMPLÈTE DE L’AGENT 3
# ==================================================
class InteractionFactor(StrictBaseModel):
    factor: str
    description: str
    evidence: str
    evidence_type: str
    confidence: float


class InteractionDynamics(StrictBaseModel):
    facilitating_factors: list[InteractionFactor] = Field(default_factory=list)
    hindering_factors: list[InteractionFactor] = Field(default_factory=list)

class Agent3Output(StrictBaseModel):
    """
    Sortie complète de l'Agent 3.

    Cette sortie contient uniquement :
    - la compréhension de l'intention ;
    - l'analyse du problème ;
    - les obstacles précis ;
    - l'état temporaire ;
    - les incertitudes ;
    - l'évolution de la conversation.

    Elle ne contient aucune recommandation,
    aucune préférence et aucune mise à jour de profil.
    """
    source: str = "agent_3"
    
    user_intent: UserIntent

    problem_analysis: ProblemAnalysis

    obstacles: List[Obstacle] = Field(
        default_factory=list,
        description=(
            "Obstacles précis identifiés dans l'interaction."
        )
    )

    current_state: CurrentState

    communication_analysis: CommunicationAnalysis

    interaction_dynamics: InteractionDynamics = Field(
        default_factory=InteractionDynamics
    )

    missing_information: List[MissingInformation] = Field(
        default_factory=list,
        description=(
            "Informations manquantes empêchant une compréhension "
            "plus précise du problème."
        )
    )

    possible_causes: List[PossibleCause] = Field(
        default_factory=list,
        description=(
            "Hypothèses prudentes concernant les causes du problème."
        )
    )

    conversation_evolution: List[ConversationEvolution] = Field(
        default_factory=list,
        description=(
            "Évolutions observées par rapport aux interactions précédentes."
        )
    )

    previous_intervention_assessment: PreviousInterventionAssessment

    uncertainties: List[str] = Field(
        default_factory=list,
        description=(
            "Éléments qui restent incertains après l'analyse."
        )
    )

    summary_for_agent_4: str = Field(
        description=(
            "Résumé factuel destiné à l'Agent 4. "
            "Il ne doit contenir aucune solution, recommandation "
            "ou décision de profiling."
        )
    )