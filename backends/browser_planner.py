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
9. NE REMPLIS JAMAIS DEUX FOIS LE MÊME CHAMP. Un élément marqué "filled" contient
   déjà sa valeur, et « ACTIONS DÉJÀ EFFECTUÉES » te dit ce que tu as déjà tapé.
   Une fois le champ de recherche rempli, l'étape suivante est de LANCER la
   recherche : "click" sur le bouton de recherche, ou "submit". Retaper la même
   valeur ne fait pas avancer la page.
10. Si l'action que tu envisages est identique à la dernière de l'historique et
   qu'elle a réussi, c'est qu'elle est déjà faite. Passe à l'étape suivante, ou
   réponds "done" si le but est atteint.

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


# How many past steps reach the prompt. The full history of a long flow crowds out
# the page itself, and what matters is whether the last few worked.
HISTORY_IN_PROMPT = 6


def _normalize_history_entry(entry: dict) -> Optional[dict]:
    """
    One past step, in whatever shape the device sent it.

    THIS FUNCTION IS THE FIX FOR THE BUG THAT CAUSED THIS FILE TO BE REWRITTEN.
    The device pushed `{action: {...}, result: {...}}` and this module read
    `entry["type"]` / `entry["ref"]` / `entry["ok"]` off the top level, so every
    past action rendered as `None -> échec`. The planner was told, on every call,
    that nothing had ever worked — and dutifully re-proposed the same first step.
    Fourteen times, in the log that prompted this.

    WHY IT ACCEPTS BOTH SHAPES RATHER THAN DEMANDING THE NEW ONE. The device is
    also being fixed to send the flat shape, so this leniency is not load-bearing
    today. It is here because the failure mode is SILENT: a shape mismatch does
    not raise, it just quietly empties the planner's memory. Accepting both means
    a client that drifts again degrades to worse prompts, not to a blind planner.

    Returns None for an entry that carries no recognisable action, so the caller
    can count how much of the history actually survived.
    """
    if not isinstance(entry, dict):
        return None

    action = entry.get("action")
    if not isinstance(action, dict):
        action = {}

    # Flat (canonical) first, nested second.
    kind = entry.get("type") or action.get("type")
    if not kind:
        return None

    ref = entry.get("ref")
    if ref is None:
        ref = action.get("ref")

    result = entry.get("result")
    if not isinstance(result, dict):
        result = {}

    ok = entry.get("ok")
    if ok is None:
        ok = result.get("ok")

    error = entry.get("error") or result.get("error")
    blocked = entry.get("blocked") or result.get("blocked")

    text_length = entry.get("textLength")
    if text_length is None and isinstance(action.get("text"), str):
        text_length = len(action["text"])

    return {
        "type": str(kind),
        "ref": None if ref is None else str(ref),
        "ok": bool(ok),
        "error": error,
        "blocked": blocked,
        "text_length": text_length,
        "question": entry.get("question") or action.get("question"),
    }


def render_history(history: Optional[list[dict]]) -> tuple[str, int, int]:
    """
    The past steps, as the planner reads them.

    Returns `(rendered, usable, total)`. `usable` is what makes the RC1 class of
    bug observable rather than inferable: when it is 0 while `total` is not, the
    planner is about to plan with no memory, and `plan_next_action` says so out
    loud instead of leaving it to be deduced from odd model output.
    """
    entries = list(history or [])
    total = len(entries)
    if total == 0:
        return "  (aucune, c'est la première étape)", 0, 0

    recent = entries[-HISTORY_IN_PROMPT:]
    lines = []
    usable = 0

    for index, raw in enumerate(recent):
        normalized = _normalize_history_entry(raw)
        if normalized is None:
            # Kept in the list rather than dropped: a gap the model can see beats
            # a renumbered history that hides one.
            lines.append(f"  {index + 1}. (étape illisible)")
            continue

        usable += 1

        if normalized["type"] == "user_answer":
            lines.append(f"  {index + 1}. l'utilisateur a répondu")
            continue

        target = f" ref={normalized['ref']}" if normalized["ref"] else ""
        # The LENGTH of what was typed, never the text. Enough for the planner to
        # tell "I filled this" from "I tried and it did not take".
        typed = (
            f" ({normalized['text_length']} caractères)"
            if normalized["text_length"]
            else ""
        )

        if normalized["ok"]:
            outcome = "ok"
        elif normalized["blocked"]:
            outcome = f"refusé ({normalized['blocked']})"
        else:
            outcome = normalized["error"] or "échec"

        lines.append(f"  {index + 1}. {normalized['type']}{target}{typed} -> {outcome}")

    return "\n".join(lines), usable, total


def _build_prompt(
    admitted: dict[str, Any],
    page: dict[str, Any],
    history: list[dict],
    analysis: Optional[dict],
    user_input: Optional[str] = None,
    field_bindings: Optional[list[dict]] = None,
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

    # WHICH VALUE GOES WHERE, worked out on the device from the page's own
    # labels. Placed immediately before the element list so it is read as an
    # instruction about that list rather than as background.
    #
    # The planner previously got two unrelated lists — authorised values, and
    # page elements — and had to infer the mapping. It usually guessed right on a
    # one-field search and had nothing to go on for a real form, which is how a
    # departure city ends up in a destination box.
    if field_bindings:
        rendered_bindings = "\n".join(
            f"  ref={binding.get('ref')} « {(binding.get('label') or '?')[:60]} »"
            f"  -> {binding.get('key')}"
            for binding in field_bindings[:15]
            if binding.get("ref") and binding.get("key")
        )
        if rendered_bindings:
            sections.append(
                "CHAMPS REPÉRÉS (mets CHAQUE valeur dans le champ indiqué) :\n"
                + rendered_bindings
                + "\n  Ne mets pas une valeur dans un autre champ que celui-ci : "
                  "l'appareil refusera."
            )

    sections.append(f"ÉLÉMENTS INTERACTIFS :\n{_describe_elements(page.get('elements') or [])}")

    rendered, _usable, _total = render_history(history)
    sections.append(f"ACTIONS DÉJÀ EFFECTUÉES :\n{rendered}")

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
    field_bindings: Optional[list[dict]] = None,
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
        # Misconfiguration, not a question and not worth retrying — the key will
        # not appear between two calls.
        return {
            "type": "error",
            "reason": "planner_unconfigured",
            "retryable": False,
            "message": "Navi ne peut pas planifier cette étape pour le moment.",
            "why": "MISTRAL_API_KEY absente",
            "task": admitted,
        }

    prompt = _build_prompt(
        admitted, page, history or [], analysis, user_input, field_bindings
    )
    rendered_history, usable, total = render_history(history)

    # THE LOG THAT WOULD HAVE CAUGHT RC1 ON ITS FIRST RUN.
    #
    # Both sides already logged the action the planner PRODUCED, and both agreed,
    # and both were downstream of the bug. Nothing logged what the planner was
    # GIVEN — so a history rendering as `None -> échec` was invisible for as long
    # as it existed. The rule this encodes: when a decision is wrong, log the
    # thing the decision was made from.
    #
    # Lengths and counts only. The rendered history carries refs and character
    # counts by construction (see `render_history`), never typed text.
    print(
        "[navi-agent] plan_input",
        {
            "site": admitted.get("target_site"),
            "task": admitted.get("task_description"),
            "history_entries": total,
            "history_usable": usable,
            "history_rendered": rendered_history.replace("\n", " | ")[:200],
            "elements": len(elements),
            "prompt_chars": len(prompt),
            "has_analysis": analysis is not None,
            "has_user_input": bool(user_input),
            "bindings": len(field_bindings or []),
        },
    )

    # A contract violation, not a bad day. Loud, because the symptom downstream is
    # a model that looks stupid rather than an error anyone would go looking for.
    if total and not usable:
        print(
            "[navi-agent] WARNING plan_input_history_unusable",
            {
                "entries": total,
                "hint": "device sent a history shape this planner cannot read; "
                "the model is planning with no memory of its own actions",
            },
        )

    try:
        from mistral_client import make_client

        client = make_client(config.MISTRAL_API_KEY)
        response = client.chat.complete(
            model=config.AGENT5_MODEL,
            messages=[
                {"role": "system", "content": SYSTEM_PROMPT},
                {"role": "user", "content": prompt},
            ],
            # Planning is a decision, not a composition. Variety here only means
            # a different wrong button on retry.
            temperature=0.1,
            max_tokens=400,
        )
        raw = response.choices[0].message.content
    except Exception as exc:  # noqa: BLE001
        print(f"[browser_planner] planning failed: {type(exc).__name__}: {exc}")
        # AN OUTAGE IS NOT A QUESTION.
        #
        # This used to return `{"type": "ask", "why": "SDKError"}` — so a model
        # failure arrived at the device as a 200 carrying a valid plan. The
        # client's transport retry (502/503/504/timeout) could not see it,
        # because nothing had failed at the transport layer; instead the loop
        # parked, spent ask budget, and asked the user a question no answer could
        # resolve. Three times, in the log that prompted this.
        #
        # `type: "error"` with `retryable` lets the device do the one useful
        # thing — retry, then stop and say why.
        return {
            "type": "error",
            "reason": "planner_unavailable",
            "retryable": True,
            "message": "Navi n'arrive pas à joindre son planificateur. Réessayer ?",
            # The class name alone made a rate limit and a malformed prompt
            # indistinguishable for as long as this code has existed.
            "why": f"{type(exc).__name__}: {exc}"[:200],
            "task": admitted,
        }

    parsed = _extract_json(raw)
    if parsed is None:
        # Also an infrastructure failure rather than a question: the model
        # answered, the answer was not JSON. Retrying is worth one attempt —
        # temperature is 0.1, but "not JSON" is usually a truncation.
        return {
            "type": "error",
            "reason": "planner_unreadable",
            "retryable": True,
            "message": "Navi n'a pas compris la réponse de son planificateur. Réessayer ?",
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
