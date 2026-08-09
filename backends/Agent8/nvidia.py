import asyncio
import importlib.metadata
import os
import warnings

# Suppress deprecation warnings
warnings.filterwarnings("ignore")

from browser_use import Agent, Browser, BrowserConfig
from langchain_openai import ChatOpenAI

print("browser-use version:", importlib.metadata.version("browser-use"))
print("Installation OK ✅")

NVIDIA_API_KEY = ""

# Set environment variables to eliminate OpenAI missing key warnings
os.environ["OPENAI_API_KEY"] = NVIDIA_API_KEY
os.environ["NVIDIA_API_KEY"] = NVIDIA_API_KEY

# meta/llama-3.3-70b-instruct on NVIDIA NIM handles tool calling message structures perfectly
llm = ChatOpenAI(
    api_key=NVIDIA_API_KEY,
    base_url="https://integrate.api.nvidia.com/v1",
    model="mistralai/mistral-medium-3.5-128b",
    temperature=0.2,
    max_tokens=2048,
)
print("LLM NVIDIA Llama 3.3 70B ready ✅")

user_data_dir = os.path.join(os.getcwd(), "browser_profile")

browser = Browser(
    config=BrowserConfig(
        headless=False,
        user_data_dir=user_data_dir,
    )
)
print("Browser ready ✅")


async def execute_interactive_step(browser_context, user_prompt):
    instruction = (
        f"Perform ONLY the immediate action for this user command: '{user_prompt}'. "
        f"Do not close the page or open unnecessary tabs."
    )

    agent = Agent(
        task=instruction,
        llm=llm,
        browser_context=browser_context,
        use_vision=False,
        enable_memory=False
    )

    history = await agent.run(max_steps=2)
    return history.final_result()


async def main():
    print("\n==========================================")
    print("🤖 Agent Interactif Démarré (NVIDIA) !")
    print("==========================================\n")

    browser_context = await browser.new_context()
    page = await browser_context.get_current_page()

    print("⏳ Loading Google homepage...")
    try:
        await page.goto("https://www.google.com", wait_until="domcontentloaded", timeout=60000)
    except Exception as e:
        print(f"⚠️ Initial load warning: {e}. Retrying navigation...")
        await page.goto("https://www.google.com", wait_until="commit", timeout=60000)

    while True:
        current_page = await browser_context.get_current_page()
        url = current_page.url if current_page else "N/A"
        title = await current_page.title() if current_page else "N/A"

        print("\n" + "=" * 50)
        print(f"📍 URL Actuelle : {url}")
        print(f"📄 Titre        : {title}")
        print("=" * 50)

        prompt = input("\n🤖 Que voulez-vous faire sur cette page ? (type 'exit' ou 'quit' pour fermer) : ")

        if prompt.lower() in ["exit", "quit"]:
            print("Fermeture du navigateur... Au revoir !")
            await browser_context.close()
            await browser.close()
            break

        if not prompt.strip():
            continue

        print("\n⏳ Exécution de l'action...")
        result = await execute_interactive_step(browser_context, prompt)

        if result:
            print(f"✅ Résultat : {result}")

        await asyncio.sleep(1)


if __name__ == "__main__":
    asyncio.run(main())
