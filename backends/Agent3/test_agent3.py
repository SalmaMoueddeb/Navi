import json

from agent3 import Agent3


def main() -> None:
    agent = Agent3()

    result = agent.analyze(
        current_message=(
            "je comprend plus rien ça fait deux heure que je remplis "
            "ces papiers fais plus court stp"
        ),
        conversation_history=[
            {
                "role": "assistant",
                "content": (
                    "Vous devez premièrement ouvrir la rubrique dédiée aux "
                    "démarches administratives, puis sélectionner le formulaire."
                ),
            },
            {
                "role": "user",
                "content": "je trouve pas",
            },
            {
                "role": "assistant",
                "content": (
                    "Regardez dans le menu principal, puis sélectionnez "
                    "la catégorie Mes démarches."
                ),
            },
        ],
        current_profile={
            "preferred_interaction_mode": "text",
            "preferred_response_length": "normal",
        },
        interaction_mode="text",
        response_time_seconds=52,
        session_duration_minutes=125,
        previous_adaptations=[
            "step_by_step_guidance",
        ],
    )

    print(
        json.dumps(
            result.model_dump(),
            ensure_ascii=False,
            indent=2,
        )
    )


if __name__ == "__main__":
    main()