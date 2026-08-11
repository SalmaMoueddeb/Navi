"""
LangChain-compatible NVIDIA chat client for browser_use.Agent(llm=...).

Only used by agent_live.py as a fallback tier when OpenRouter is unavailable.
For the text-planner cascade (Agent8/page_adapter), see nvidia_client.py instead
— that one already goes through llm_gateway; this one exists because
browser_use.Agent needs a LangChain BaseChatModel instance, not a plain function.
"""

import json
import logging
import re
import time
from typing import Any, List, Optional

import requests
from json_repair import repair_json
from langchain_core.language_models.chat_models import BaseChatModel
from langchain_core.messages import AIMessage, BaseMessage
from langchain_core.outputs import ChatGeneration, ChatResult

log = logging.getLogger("nvidia_llm")


class NvidiaChatModel(BaseChatModel):
    """LangChain wrapper around NVIDIA's integrate.api.nvidia.com chat completions endpoint."""

    api_key: str
    model_name: str = "meta/llama-3.1-8b-instruct"
    temperature: float = 0.2
    top_p: float = 0.95
    max_tokens: int = 4096
    invoke_url: str = "https://integrate.api.nvidia.com/v1/chat/completions"
    max_retries: int = 3
    base_backoff_sec: float = 2.0

    @property
    def _llm_type(self) -> str:
        return "nvidia-chat"

    @staticmethod
    def _to_nvidia_messages(messages: List[BaseMessage]) -> List[dict]:
        role_map = {"human": "user", "ai": "assistant", "system": "system"}
        return [{"role": role_map.get(m.type, "user"), "content": m.content} for m in messages]

    @staticmethod
    def _clean_and_repair_json(raw: str) -> str:
        text = raw.strip()
        if not text:
            return text

        fence_match = re.search(r"```(?:json)?\s*(\{.*\})\s*```", text, re.DOTALL)
        if fence_match:
            text = fence_match.group(1)

        if not text.lstrip().startswith("{"):
            return text

        try:
            json.loads(text)
            return text
        except (json.JSONDecodeError, ValueError):
            repaired = repair_json(text)
            if not repaired or not repaired.strip():
                log.warning("json_repair produced empty output, keeping original: %r", text)
                return text
            if repaired != text:
                log.warning("Repaired malformed JSON. Raw: %r Repaired: %r", text, repaired)
            return repaired

    def _generate(
        self,
        messages: List[BaseMessage],
        stop: Optional[List[str]] = None,
        run_manager: Optional[Any] = None,
        **kwargs: Any,
    ) -> ChatResult:
        headers = {
            "Authorization": f"Bearer {self.api_key}",
            "Accept": "application/json",
        }
        payload = {
            "messages": self._to_nvidia_messages(messages),
            "model": self.model_name,
            "max_tokens": self.max_tokens,
            "stream": False,
            "temperature": self.temperature,
            "top_p": self.top_p,
        }

        for attempt in range(self.max_retries + 1):
            response = requests.post(self.invoke_url, headers=headers, json=payload, timeout=30)

            if response.status_code == 429 and attempt < self.max_retries:
                sleep_time = self.base_backoff_sec * (2**attempt)
                log.warning("Rate limited (429). Retrying in %ss...", sleep_time)
                time.sleep(sleep_time)
                continue

            response.raise_for_status()
            data = response.json()
            content = data["choices"][0]["message"]["content"]
            content = self._clean_and_repair_json(content)

            message = AIMessage(content=content)
            return ChatResult(generations=[ChatGeneration(message=message)])
