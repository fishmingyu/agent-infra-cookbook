"""Talking to the model: HTTP requests, response parsing and streaming, behind one `respond()`;
and the check of a final answer that must match a JSON schema."""

from agent.model.client import (DEFAULT_MODEL, Client, ModelClient, ModelLimits, ScriptedClient, chat, chat_stream,
                                context_window, model_limits, read_limits)
from agent.model.extract import extract_response
from agent.model.output import parse_output, response_format
from agent.model.response import Response, respond
from agent.model.stream import StreamAccumulator
from agent.model.stream_base import iter_sse_data

__all__ = ["DEFAULT_MODEL", "Client", "ModelClient", "ModelLimits", "Response", "ScriptedClient", "StreamAccumulator",
           "chat", "chat_stream", "context_window", "extract_response", "iter_sse_data", "model_limits",
           "parse_output", "read_limits", "respond", "response_format"]
