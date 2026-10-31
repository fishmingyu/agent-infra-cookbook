"""Talking to the model: HTTP requests, response parsing and streaming, behind one `respond()`;
and the check of a final answer that must match a JSON schema."""

from agent.model.client import (DEFAULT_MODEL, Client, ModelClient, ScriptedClient, chat, chat_stream,
                                context_window)
from agent.model.extract import extract_response
from agent.model.output import parse_output, response_format
from agent.model.response import Response, respond
from agent.model.stream import StreamAccumulator, iter_sse_data

__all__ = ["DEFAULT_MODEL", "Client", "ModelClient", "Response", "ScriptedClient", "StreamAccumulator", "chat",
           "chat_stream", "context_window", "extract_response", "iter_sse_data", "parse_output", "respond",
           "response_format"]
