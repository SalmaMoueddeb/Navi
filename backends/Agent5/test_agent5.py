import json
from agent5 import Agent5

EXAMPLES = [
    "Take me to the SNCF website",
    "I need to book a train ticket from Paris to Lyon tomorrow",
    "I want to buy a backpack",
    "Take me to refundmytaxes-now123.biz",
]


def main():
    agent = Agent5()
    mode = f"LLM ({agent.provider})" if agent.use_llm else "offline stub (no MISTRAL_API_KEY/ANTHROPIC_API_KEY set)"
    print(f"Running Agent 5 in {mode} mode\n")

    for text in EXAMPLES:
        print(f"> {text}")
        result = agent.handle(text, profile={"conditions": []}, output_modality="text")
        print(json.dumps(result, indent=2))
        print("-" * 50)


if __name__ == "__main__":
    main()
