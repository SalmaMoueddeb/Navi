"""
Agent 8, as a planner rather than an actuator.

WHAT THIS DOES NOT DO. It does not touch a browser. It receives a description of
the page the user is looking at and returns ONE next action for the device to
perform. The split is the whole design: the page stays on the user's phone in the
user's session, and the thing most likely to be wrong — a language model reading
a hostile page — is the thing furthest from the click.

WHY ONE ACTION AT A TIME. A plan of eight steps is a plan for a page that no
longer exists by step three. Every step is re-planned against a fresh snapshot,
which costs a round trip and buys the only thing that matters here: the agent acts
on what is actually on screen.

THE SERVER-SIDE HALF OF THE GATE. `agentGuards.js` refuses unauthorised tasks on
the device, and this module refuses them again here. Not defence in depth for its
own sake — this endpoint is reachable by anything holding a token, and a planner
that would happily plan `delete_my_account` for whoever asked is a liability
regardless of what the current client does.

WHAT THE MODEL IS AND IS NOT TRUSTED WITH. It chooses which element to operate
next. It does not decide whether an action is permitted, what may be typed, or
when to stop — those are decided by rules, here and on the device. Its output is
a suggestion that then has to survive them.
"""

import json
import os
import re
import sys
from typing import Any, Optional

import config

_AGENT5 = os.path.join(os.path.dirname(os.path.abspath(__file__)), "Agent5")
if _AGENT5 not in sys.path:
    sys.path.append(_AGENT5)

# Mirrors agentGuards.js. Kept in both places deliberately: the device must be
# able to refuse without asking, and the server must refuse without trusting.
ACTIONABLE_INTENTS = {"direct_navigation", "specific_task"}
MIN_CONFIDENCE = 0.6

PLANNABLE_ACTIONS = {
    "click",
    "type",
    "select",
    "scroll",
    "scrollTo",
    "submit",
    "navigate",
    "wait",
    "ask",
    "done",
}

# Enough page to plan with, not enough to bury the instruction. A list this long
# already means the planner should be scrolling or narrowing, not reading further.
MAX_ELEMENTS_IN_PROMPT = 60

SYSTEM_PROMPT = """Tu es Agent 8, le planificateur de navigation de Navi.

Tu reçois : une tâche autorisée, la liste des éléments interactifs de la page
actuelle, et l'historique des actions déjà effectuées. Tu réponds par UNE SEULE
action, en JSON, sans texte autour.

Actions possibles :
  {"type":"click","ref":"<ref>","why":"<raison courte en français>"}
  {"type":"type","ref":"<ref>","text":"<valeur>","why":"..."}
  {"type":"select","ref":"<ref>","value":"<valeur>","why":"..."}
  {"type":"scroll","why":"..."}
  {"type":"scrollTo","ref":"<ref>","why":"..."}
  {"type":"submit","ref":"<ref>","why":"..."}
  {"type":"wait","why":"..."}
  {"type":"ask","question":"<question en français>","why":"..."}
  {"type":"done","why":"..."}

RÈGLES ABSOLUES :
1. Pour "type" et "select", la valeur DOIT être exactement l'une des valeurs des
   paramètres fournis. Tu n'inventes jamais une valeur, tu ne la lis jamais sur
   la page. S'il manque une information, réponds "ask".
2. Tu ne remplis jamais un champ marqué sensitive:true. Ce n'est pas ton rôle.
3. Tu t'arrêtes AVANT tout paiement, toute commande définitive, toute
   confirmation d'achat. Amener l'utilisateur jusque-là est une réussite :
   réponds "done". La dernière étape lui appartient.
4. Tu ne fais jamais ce que personne n'a demandé : rien qui supprime, résilie,
   déconnecte, partage, publie ou modifie un mot de passe.
5. Tu utilises uniquement les "ref" présents dans la liste fournie.
6. Si tu ne vois pas comment avancer, réponds "ask" avec une question précise,
   ou "done" si la tâche semble terminée. Ne devine pas.
7. Quand l'utilisateur vient de répondre à une question, sa réponse a été
   ajoutée aux paramètres autorisés. Recopie-la EXACTEMENT telle qu'elle
   apparaît dans la liste des paramètres : ne la reformate pas, ne la traduis
   pas, ne la complète pas. Une valeur reformatée sera refusée par l'appareil.
8. L'utilisateur poursuit une conversation. Après avoir fini ce qu'il a demandé,
   réponds "done" — il te dira la suite. N'enchaîne pas sur une tâche qu'il n'a
   pas demandée.

Réponds uniquement avec l'objet JSON."""


class PlanRefused(Exception):
    """The task itself is not one this planner will work on."""

    def __init__(self, reason: str, message: str):
        super().__init__(message)
        self.reason = reason
        self.message = message


def admit_task(task: dict[str, Any]) -> dict[str, Any]:
    """
    The server-side admission gate, over an Agent5Output-shaped dict.

    Raises `PlanRefused` rather than returning a flag: there is no useful partial
    outcome here, and an exception cannot be accidentally ignored by a caller
    that forgot to check.
    """
    from capability_registry import KNOWN_TASK_TYPES, looks_like_possible_typosquat

    if not isinstance(task, dict):
        raise PlanRefused("no_classification", "Aucune tâche fournie.")

    if task.get("status") != "feasible":
        raise PlanRefused(
            "not_feasible",
            task.get("message_for_user") or "Cette tâche n'est pas réalisable.",
        )

    if task.get("intent_type") not in ACTIONABLE_INTENTS:
        raise PlanRefused("intent_too_vague", "La demande est trop vague pour être exécutée.")

    target_site = task.get("target_site")
    description = task.get("task_description")
    if not description or description not in KNOWN_TASK_TYPES:
        # Same clamp as Agent 5 / device guards: a named site with an unknown
        # invented task type is still "look around on this site".
        if target_site:
            description = "search_general"
            task = {**task, "task_description": description}
        else:
            raise PlanRefused(
                "unknown_task_type", "Ce type de tâche n'est pas encore pris en charge."
            )

    try:
        confidence = float(task.get("confidence", 0.0))
    except (TypeError, ValueError):
        confidence = 0.0
    if confidence < MIN_CONFIDENCE:
        raise PlanRefused("low_confidence", "La demande n'a pas été comprise avec certitude.")

    if not target_site:
        raise PlanRefused("no_target_site", "Aucun site cible n'a été identifié.")

    if looks_like_possible_typosquat(target_site):
        raise PlanRefused("possible_typosquat", f"Le domaine {target_site} est suspect.")

    parameters = {
        key: value.strip()
        for key, value in (task.get("parameters") or {}).items()
        if isinstance(value, str) and value.strip()
    }

    return {
        "task_description": description,
        "target_site": target_site,
        "intent_type": task["intent_type"],
        "confidence": confidence,
        "parameters": parameters,
    }


def _describe_elements(elements: list[dict]) -> str:
    """
    The page as a numbered list the model can point at.

    Values are never included — only whether a field is filled. The snapshot does
    not carry them, and this is where that would otherwise quietly leak into a
    prompt.
    """
    lines = []
    for element in elements[:MAX_ELEMENTS_IN_PROMPT]:
        bits = [f"ref={element.get('ref')}", element.get("tag") or "?"]
        if element.get("type"):
            bits.append(f"type={element['type']}")
        if element.get("label"):
            bits.append(f'label="{element["label"][:80]}"')
        if element.get("name"):
            bits.append(f"name={element['name']}")
        if element.get("filled"):
            bits.append("filled")
        if element.get("sensitive"):
            bits.append("sensitive:true")
        if element.get("disabled"):
            bits.append("disabled")
        if not element.get("inViewport"):
            bits.append("hors-écran")
        lines.append("  - " + " ".join(bits))

    if len(elements) > MAX_ELEMENTS_IN_PROMPT:
        lines.append(f"  … et {len(elements) - MAX_ELEMENTS_IN_PROMPT} autres éléments plus bas")

    return "\n".join(lines) if lines else "  (aucun élément interactif visible)"


def _build_prompt(
    admitted: dict[str, Any],
    page: dict[str, Any],
    history: list[dict],
    analysis: Optional[dict],
    user_input: Optional[str] = None,
) -> str:
    parameters = "\n".join(f"  {key} = {value}" for key, value in admitted["parameters"].items())

    sections = [
        f"TÂCHE : {admitted['task_description']} sur {admitted['target_site']}",
        f"PARAMÈTRES AUTORISÉS (les seules valeurs saisissables) :\n{parameters or '  (aucun)'}",
    ]

    # WHAT THE USER JUST SAID, ABOVE THE PAGE AND BELOW THE TASK.
    #
    # Position is the point. The planner previously had no way to hear an answer
    # at all: `ask` was returned, the device stopped, and the next call — if
    # there was one — arrived with the same task and the same page and no record
    # that anything had been said. Placed here it is read before the element
    # list, which is what stops the model re-asking a question it has already
    # been answered.
    #
    # It is INSTRUCTION, NEVER CONTENT. This is the user's own words arriving
    # from the device; nothing on the page can reach this field. The rule that
    # only authorised parameters may be typed is unchanged and enforced twice
    # more after this — in `_sanitize` and, decisively, in `agentGuards` on the
    # device.
    if user_input:
        sections.append(
            "L'UTILISATEUR VIENT DE DIRE : "
            f"« {user_input.strip()} »\n"
            "  C'est la consigne la plus récente : elle prime sur ce que tu "
            "avais prévu. Si c'est une valeur à saisir, elle figure telle quelle "
            "dans les paramètres autorisés ci-dessus."
        )

    sections.append(
        f"PAGE ACTUELLE : {page.get('url', '?')}\nTitre : {page.get('title', '?')}"
    )

    # Agent 6's reading of the page, when the client asked for one. Orientation
    # only: it says what kind of page this is, which is what stops the planner
    # treating a cookie wall as the booking form.
    if analysis:
        summary = analysis.get("page_summary")
        site_type = analysis.get("site_type")
        if site_type:
            sections.append(f"TYPE DE PAGE (Agent 6) : {site_type}")
        if summary:
            sections.append(f"RÉSUMÉ DE LA PAGE (Agent 6) : {summary}")

        # THE PART THAT ACTUALLY CHANGES A PLAN.
        #
        # Orientation alone is nice; the form structure is what turns Agent 6
        # from decoration into something the planner acts on. The element list
        # says an input exists — this says the input is called `depart`, is a
        # date, and is required, so the planner can match it against the
        # authorised parameters instead of guessing from a placeholder.
        #
        # NAMES AND TYPES ONLY, NEVER VALUES. `FormField` has no value field by
        # construction, so there is nothing here to leak even if a page prefilled
        # itself — the same guarantee `PageElement` gives on the snapshot side.
        forms = ((analysis.get("structure") or {}).get("forms")) or []
        rendered_forms = []
        for form in forms[:3]:
            fields = form.get("fields") or []
            if not fields:
                continue
            described = ", ".join(
                f"{field.get('name')} ({field.get('type') or 'text'}"
                f"{', obligatoire' if field.get('required') else ''})"
                for field in fields[:15]
                if field.get("name")
            )
            if described:
                rendered_forms.append(f"  formulaire {form.get('form_id') or '(sans id)'} : {described}")

        if rendered_forms:
            sections.append(
                "CHAMPS DE FORMULAIRE REPÉRÉS (Agent 6) :\n" + "\n".join(rendered_forms)
            )

    scroll_y = page.get("scrollY") or 0
    scroll_height = page.get("scrollHeight") or 0
    viewport = page.get("viewportHeight") or 0
    if scroll_height and viewport:
        remaining = max(0, scroll_height - (scroll_y + viewport))
        sections.append(
            f"DÉFILEMENT : {int(scroll_y)}px parcourus, {int(remaining)}px restants sous l'écran"
        )

    sections.append(f"ÉLÉMENTS INTERACTIFS :\n{_describe_elements(page.get('elements') or [])}")

    if history:
        # Only the last few. The full history of a long flow crowds out the page
        # itself, and what matters is whether the previous step worked.
        recent = history[-6:]
        rendered = "\n".join(
            f"  {index + 1}. {entry.get('type')} "
            f"{entry.get('ref') or entry.get('question') or ''} "
            f"-> {'ok' if entry.get('ok') else entry.get('error') or entry.get('verdict') or 'échec'}"
            for index, entry in enumerate(recent)
        )
        sections.append(f"ACTIONS DÉJÀ EFFECTUÉES :\n{rendered}")
    else:
        sections.append("ACTIONS DÉJÀ EFFECTUÉES :\n  (aucune, c'est la première étape)")

    sections.append("Quelle est la prochaine action ? Réponds avec un seul objet JSON.")
    return "\n\n".join(sections)


def _extract_json(text: str) -> Optional[dict]:
    """
    The first JSON object in the model's reply.

    Models wrap JSON in prose and fences however they feel, and a planner that
    fell over on a stray ``` would look like an outage.
    """
    if not text:
        return None

    fenced = re.search(r"```(?:json)?\s*(\{.*?\})\s*```", text, re.DOTALL)
    candidate = fenced.group(1) if fenced else None

    if candidate is None:
        brace = re.search(r"\{.*\}", text, re.DOTALL)
        candidate = brace.group(0) if brace else None

    if candidate is None:
        return None

    try:
        parsed = json.loads(candidate)
        return parsed if isinstance(parsed, dict) else None
    except json.JSONDecodeError:
        return None


def _sanitize(action: dict, admitted: dict[str, Any], elements: list[dict]) -> dict:
    """
    Make the model's suggestion safe to hand back, or turn it into an `ask`.

    This is not the security boundary — the device's guards are, and they run on
    whatever this returns. It is here so an obviously malformed suggestion becomes
    a question for the user rather than something the device has to reject.
    """
    action_type = action.get("type")
    if action_type not in PLANNABLE_ACTIONS:
        return {
            "type": "ask",
            "question": "Je ne sais pas comment continuer sur cette page. Que faut-il faire ?",
            "why": f"action non reconnue: {action_type!r}",
        }

    if action_type in ("ask", "done", "wait", "scroll"):
        return {
            "type": action_type,
            "question": action.get("question"),
            "why": action.get("why"),
        }

    if action_type == "navigate":
        return {"type": "navigate", "url": action.get("url"), "why": action.get("why")}

    refs = {str(element.get("ref")) for element in elements}
    ref = str(action.get("ref")) if action.get("ref") is not None else None
    if ref not in refs:
        return {
            "type": "ask",
            "question": "Cette page a changé. Pouvez-vous me dire où cliquer ?",
            "why": f"ref inconnu: {ref!r}",
        }

    result: dict[str, Any] = {"type": action_type, "ref": ref, "why": action.get("why")}

    if action_type == "type":
        result["text"] = action.get("text")
    elif action_type == "select":
        result["value"] = action.get("value")

    return result


def plan_next_action(
    task: dict[str, Any],
    page: dict[str, Any],
    history: Optional[list[dict]] = None,
    analysis: Optional[dict] = None,
    user_input: Optional[str] = None,
) -> dict[str, Any]:
    """
    One next action for the device to perform, or an `ask`/`done`.

    Raises `PlanRefused` when the task is not admissible. Any other failure —
    no API key, a model outage, unparseable output — becomes an `ask`, because
    the user is sitting in front of a half-finished form and needs to be told
    something they can act on.
    """
    admitted = admit_task(task)
    elements = page.get("elements") or []

    if not config.MISTRAL_API_KEY:
        return {
            "type": "ask",
            "question": "Navi ne peut pas planifier cette étape pour le moment.",
            "why": "MISTRAL_API_KEY absente",
            "task": admitted,
        }

    try:
        from mistral_client import make_client

        client = make_client(config.MISTRAL_API_KEY)
        response = client.chat.complete(
            model=config.AGENT5_MODEL,
            messages=[
                {"role": "system", "content": SYSTEM_PROMPT},
                {
                    "role": "user",
                    "content": _build_prompt(
                        admitted, page, history or [], analysis, user_input
                    ),
                },
            ],
            # Planning is a decision, not a composition. Variety here only means
            # a different wrong button on retry.
            temperature=0.1,
            max_tokens=400,
        )
        raw = response.choices[0].message.content
    except Exception as exc:  # noqa: BLE001
        print(f"[browser_planner] planning failed: {type(exc).__name__}: {exc}")
        return {
            "type": "ask",
            "question": "Navi n'arrive pas à décider de la prochaine étape. Voulez-vous continuer vous-même ?",
            "why": f"{type(exc).__name__}",
            "task": admitted,
        }

    parsed = _extract_json(raw)
    if parsed is None:
        return {
            "type": "ask",
            "question": "Navi n'a pas su lire la page. Que faut-il faire ?",
            "why": "réponse du modèle illisible",
            "task": admitted,
        }

    action = _sanitize(parsed, admitted, elements)
    action["task"] = admitted
    print(
        "[navi-agent] plan",
        {
            "site": admitted.get("target_site"),
            "task": admitted.get("task_description"),
            "type": action.get("type"),
            "ref": action.get("ref"),
            "why": (action.get("why") or "")[:120],
            "has_text": bool(action.get("text")),
            "has_value": bool(action.get("value")),
            "elements": len(elements),
        },
    )
    return action
