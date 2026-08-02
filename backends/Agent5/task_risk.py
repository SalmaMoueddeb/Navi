"""
Does this task need the user to say yes first?

WHY THIS IS A TABLE AND NOT A FIELD ON Agent5Output. The tier decides whether
Navi acts without asking. That makes it safety-relevant, and a safety-relevant
value authored by the model is a value a hostile page can argue for — the same
reasoning `browser_planner.py` gives for not letting the planner grade itself and
`agentGuards.js` gives for keeping its lists on the device. `task_description` is
already enum-constrained to KNOWN_TASK_TYPES in three places, so keying off it
costs nothing and cannot be talked into a different answer.

WHY NOT REUSE agentGuards.checkAction. That runs per-step, against a live element
list, after the session has started. This decision is made in chat, before there
is a page at all. They also disagree by design: `search_general` on a shop is
read-only, but its LAST step is a terminal `stop`. Folding the two together would
collapse the `stop` ≠ `block` distinction that `agentGuards.js` calls the most
important one in the file.

THE TIER IS NEVER TRANSMITTED. The device recomputes it from `task_description`
and `intent_type` — see apps/mobile/services/calculations/taskRisk.js. A tier
sent over the wire is a tier a modified client can lower.

MIRRORED IN apps/mobile/services/calculations/taskRisk.js. Duplicated on purpose,
same as KNOWN_TASK_TYPES; the two tables have to be changed together, and
tests/test_agent5_confirmation.py asserts every known task type appears here.
"""

LOW = "low"
HIGH = "high"

# Reading, searching and comparing. Nothing here spends money, books a slot, or
# writes anything the user would have to undo — so stopping to ask permission
# buys no safety and costs the user a turn. §6 of the plan doc: the confirmation
# must not become an interrogation.
LOW_RISK_TASKS = frozenset({
    "search_general",
    "search_professional",
    "check_brand_reviews",
})

# Buys, books, or orders. Every one of these ends somewhere only the user should
# go. The agent may still WALK the flow — `agentGuards.checkAction` stops it at
# the pay button — but starting it at all is a decision the user makes.
#
# `book_appointment` is here despite costing nothing: an appointment is a
# commitment to be somewhere, and an unwanted one has to be cancelled by hand.
HIGH_RISK_TASKS = frozenset({
    "buy_train_ticket",
    "buy_plane_ticket",
    "buy_backpack",
    "buy_product",
    "book_hotel",
    "order_food",
    "book_appointment",
})


# Tâches dont l'exécution consiste à TAPER un terme dans une page.
#
# Elles sont inutilisables sans `parameters["query"]` : `agentGuards.checkAction`
# n'autorise que les valeurs extraites par l'Agent 5, donc une recherche sans
# terme donne un agent qui arrive sur le site, voit le champ de recherche, et a
# l'interdiction d'y écrire quoi que ce soit.
SEARCH_TASKS = frozenset({
    "search_general",
    "search_professional",
    "check_brand_reviews",
})


def needs_query(task_description, intent_type=None):
    """
    Cette tâche a-t-elle besoin d'un terme de recherche pour être exécutable ?

    `direct_navigation` est exclu volontairement : « va sur med.tn » demande
    d'OUVRIR une page, pas d'y chercher quelque chose. Exiger un terme
    transformerait une demande claire en question inutile — exactement la
    friction que le tiering de confirmation vient d'enlever.
    """
    if intent_type == "direct_navigation":
        return False
    return task_description in SEARCH_TASKS


def risk_for(task_description, intent_type=None):
    """
    The tier for a classification. Unknown means HIGH.

    Failing closed is the whole point: a task type nobody has graded yet is one
    nobody has thought about, and the safe reading of "I don't know" is "ask".
    A new entry in KNOWN_TASK_TYPES that is not graded here therefore becomes
    slightly more annoying, never more dangerous — and the parity test fails, so
    it does not stay ungraded.

    `direct_navigation` is LOW whatever the task type says. "Va sur med.tn" is an
    instruction to open a page; asking "shall I open the page you just asked me
    to open?" is the confirmation-for-its-own-sake this tiering exists to remove.
    """
    if intent_type == "direct_navigation":
        return LOW
    if task_description in LOW_RISK_TASKS:
        return LOW
    return HIGH


def needs_confirmation(task_description, intent_type=None):
    """True when the user must say yes before Navi acts."""
    return risk_for(task_description, intent_type) == HIGH
