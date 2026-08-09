import asyncio
import importlib.metadata
import os
import warnings

from posthog import page

# Masquer tous les avertissements de dépréciation LangChain
warnings.filterwarnings("ignore")

from browser_use import Agent, Browser, BrowserConfig
from langchain_google_genai import ChatGoogleGenerativeAI

print("browser-use:", importlib.metadata.version("browser-use"))
print("Installation OK ✅")

# Remplacez par votre clé API Google AI Studio (commence par AIzaSy...)
os.environ["GOOGLE_API_KEY"] = "ekteb api key taaaek hna "

# Modèle Gemini 2.5 Flash : rapide, structuré et quotas gratuits très élevés
llm = ChatGoogleGenerativeAI(
model="gemini-2.5-flash",
temperature=0
)
print("LLM Gemini ready ✅")

user_data_dir = os.path.join(os.getcwd(), "browser_profile")

browser = Browser(
    config=BrowserConfig(
        headless=False,
        user_data_dir=user_data_dir,  # Retains cookies & session state
        chrome_instance_path=None,     # Or point to installed Chrome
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
        use_vision=False
    )

    history = await agent.run(max_steps=2)
    return history.final_result()


async def main():
    print("\n==========================================")
    print("🤖 Agent Interactif Démarré !")
    print("==========================================\n")

    browser_context = await browser.new_context()

    page = await browser_context.get_current_page()
    await page.goto("https://www.google.com", wait_until="domcontentloaded", timeout=60000)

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


if __name__ == "__main__":
    asyncio.run(main())
