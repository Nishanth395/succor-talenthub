from abc import ABC, abstractmethod
from dataclasses import dataclass


@dataclass(frozen=True)
class ProviderMetadata:
    provider: str
    model: str
    location: str
    dimensions: int | None = None


class LLMProvider(ABC):
    """Abstract interface for structured resume parsing & matching LLM calls."""

    @property
    @abstractmethod
    def metadata(self) -> ProviderMetadata:
        raise NotImplementedError

    @abstractmethod
    async def generate_structured_json(self, *, prompt: str, schema_name: str) -> dict[str, object]:
        raise NotImplementedError


class EmbeddingProvider(ABC):
    """Abstract interface for generating text embeddings for pgvector search.

    Implementations MUST read provider, model, and dimensions from runtime config.
    """

    @property
    @abstractmethod
    def metadata(self) -> ProviderMetadata:
        raise NotImplementedError

    @abstractmethod
    async def embed_texts(self, texts: list[str]) -> list[list[float]]:
        raise NotImplementedError
