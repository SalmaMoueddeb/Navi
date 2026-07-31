import json
from agent5 import Agent5


def main():
    agent = Agent5()
    mode = f"LLM ({agent.provider})" if agent.use_llm else "offline stub (no MISTRAL_API_KEY/ANTHROPIC_API_KEY set)"
    print(f"Agent 5 interactive test -- {mode} mode.")
    print("Type a request (e.g. 'book a train ticket to Lyon tomorrow'), or 'quit' to exit.\n")

    while True:
        try:
            text = input("You: ").strip()
        except (EOFError, KeyboardInterrupt):
            break
        if not text:
            continue
        if text.lower() in ("quit", "exit"):
            break

        result = agent.handle(text)
        print(json.dumps(result, indent=2))
        print()


if __name__ == "__main__":
    main()
