"""Talking to the model: HTTP requests, response parsing and streaming, behind one `respond()`."""

from agent.model.client import (DEFAULT_MODEL, Client, ModelClient, ScriptedClient, chat, chat_stream,
                                context_window)
from agent.model.extract import extract_response
from agent.model.response import Response, respond
from agent.model.stream import StreamAccumulator, iter_sse_data

__all__ = ["DEFAULT_MODEL", "Client", "ModelClient", "Response", "ScriptedClient", "StreamAccumulator", "chat",
           "chat_stream", "context_window", "extract_response", "iter_sse_data", "respond"]
