"""What each model allows: read from the API's model list, overridden per model, and followed per request."""

from dataclasses import replace
import json
import socket
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import pytest

from agent import Agent, ConfigError, ContextLimitExceeded, Hook, JSONSession, ModelLimits
from agent.context.compaction import SUMMARY_PROMPT, estimate_tokens
from agent.errors import APIError, APIStatusError, status_error
from agent.ext.evaluation.observability import Budget
from agent.model.client import Client, ScriptedClient, client_limits, model_limits, read_limits
from agent.model.extract import raise_error
from agent.model.response import context_limit_error


def reply(content=None, usage=None):
    return json.dumps({"choices": [{"message": {"role": "assistant", "content": content}, "finish_reason": "stop"}],
                       "usage": usage})


def streamed(body):
    """The SSE lines that carry a whole chat() reply as one chunk."""
    choice = json.loads(body)["choices"][0]
    chunk = {"choices": [{"index": 0, "delta": choice["message"], "finish_reason": choice["finish_reason"]}],
             "usage": json.loads(body).get("usage")}
    return iter([f"data: {json.dumps(chunk)}", "", "data: [DONE]", ""])


def is_summary_request(messages):
    return messages[0] == {"role": "system", "content": SUMMARY_PROMPT}


def long_session():
    session = JSONSession()
    for turn in range(2):
        session.add_items([{"role": "user", "content": f"old {turn} " * 300},
                           {"role": "assistant", "content": f"done {turn} " * 300}])
    return session


@pytest.fixture
def model_list(monkeypatch):
    """A local API whose `GET /models` returns `listing["data"]`, only with the key `listing["key"]` when there is
    one; `requests` records each path asked."""
    monkeypatch.setattr("agent.model.client.model_limits", model_limits)
    listing, requests = {"data": []}, []

    class Models(BaseHTTPRequestHandler):
        def do_GET(self):
            requests.append(self.path)
            body = json.dumps(listing).encode()
            key = listing.get("key")
            self.send_response(200 if key is None or self.headers["Authorization"] == f"Bearer {key}" else 401)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def log_message(self, *args):
            pass

    server = ThreadingHTTPServer(("127.0.0.1", 0), Models)
    threading.Thread(target=server.serve_forever, kwargs={"poll_interval": 0.01}, daemon=True).start()
    try:
        yield f"http://127.0.0.1:{server.server_port}/v1", listing, requests
    finally:
        server.shutdown()
        server.server_close()


# ---- reading the model list ----

def test_each_api_names_its_limits_in_its_own_fields(model_list):
    base, listing, _ = model_list
    listing["data"] = [
        # OpenRouter: one provider's limits beside a model-wide window that can be larger
        {"id": "or/m", "context_length": 1024000, "top_provider": {"context_length": 262144,
                                                                    "max_completion_tokens": 32768}},
        {"id": "or/plain", "context_length": 64000, "top_provider": {"context_length": None}},
        {"id": "deepseek", "context_window": 128000, "max_output_tokens": 8192},
        {"id": "claude", "max_input_tokens": 200000, "max_tokens": 64000},
        {"id": "gemini", "inputTokenLimit": 1048576, "outputTokenLimit": 65536},
        {"id": "lmstudio", "max_context_length": 32768},
        {"id": "vllm", "max_model_len": 16384},
        {"id": "broken", "context_length": "lots", "max_output_tokens": 0},
    ]
    found = {entry["id"]: model_limits(entry["id"], base_url=base) for entry in listing["data"]}
    assert found == {
        "or/m": ModelLimits(window=262144, output=32768),
        "or/plain": ModelLimits(window=64000),
        "deepseek": ModelLimits(window=128000, output=8192),
        "claude": ModelLimits(input=200000),  # its max_tokens is not an output limit field we read
        "gemini": ModelLimits(input=1048576, output=65536),
        "lmstudio": ModelLimits(window=32768),
        "vllm": ModelLimits(window=16384),
        "broken": ModelLimits(),
    }


def test_overrides_replace_the_listing_field_by_field(model_list):
    base, listing, requests = model_list
    listing["data"] = [{"id": "m", "context_length": 100000, "top_provider": {"max_completion_tokens": 9000}}]
    client = Client(base, limits={"m": {"context_window": 50000}})
    assert client.limits("m") == ModelLimits(window=50000, output=9000)
    assert client.context_window("m") == 50000
    assert requests == ["/v1/models"]


def test_the_list_is_not_read_when_the_overrides_give_window_and_output(model_list):
    base, _, requests = model_list
    client = Client(base, limits={"m": {"context_window": 50000, "max_output": 4000}})
    assert client.limits("m") == ModelLimits(window=50000, output=4000)
    assert requests == []


def test_the_list_is_asked_with_the_key_that_the_requests_carry(model_list, monkeypatch):
    base, listing, requests = model_list
    listing.update(key="sk-1", data=[{"id": "m", "max_model_len": 16000}])  # as a vLLM server started with a key
    monkeypatch.delenv("OPENROUTER_API_KEY", raising=False)
    assert model_limits("m", base_url=base) == ModelLimits()  # refused, which hides nothing from a later client
    for _ in range(2):
        assert Client(base, "sk-1").limits("m") == ModelLimits(window=16000)
    assert requests == ["/v1/models"] * 2  # read once for each key
    monkeypatch.setenv("OPENROUTER_API_KEY", "sk-1")
    assert Client(base).limits("m") == ModelLimits(window=16000)


def test_a_list_that_never_answers_is_waited_for_no_longer_than_the_clients_timeout(monkeypatch):
    monkeypatch.setattr("agent.model.client.model_limits", model_limits)
    with socket.create_server(("127.0.0.1", 0)) as silent:  # accepts the connection, and that is all
        client = Client(f"http://127.0.0.1:{silent.getsockname()[1]}/v1", timeout=0.2)
        started = time.monotonic()
        with pytest.raises(APIError):
            client.limits("m")
        assert time.monotonic() - started < 15  # a request of its own would wait 30 seconds


def test_overrides_outlast_an_unreachable_list(monkeypatch):
    monkeypatch.setattr("agent.model.client.model_limits", model_limits)
    client = Client("http://127.0.0.1:9/v1", limits={"m": 50000})
    assert client.limits("m") == ModelLimits(window=50000)
    with pytest.raises(APIError):  # with nothing given, an unknown window is not an answer
        Client("http://127.0.0.1:9/v1").limits("m")


@pytest.mark.parametrize("given", [{"m": 0}, {"m": {}}, {"m": {"window": 10}}])
def test_overrides_that_would_be_ignored_are_refused(given):
    with pytest.raises(ValueError):
        Client(limits=given)


# ---- the config file ----

def test_a_models_file_gives_the_default_client_its_overrides(tmp_path):
    path = tmp_path / "models.json"
    path.write_text(json.dumps({"version": 1, "models": {"m": {"context_window": 8192, "max_output": 1024}}}))
    assert read_limits(path) == {"m": ModelLimits(window=8192, output=1024)}
    agent = Agent.from_files(models_path=path, tools=[], system_prompt="")
    assert agent.client.limits("m") == ModelLimits(window=8192, output=1024)


@pytest.mark.parametrize("text", ["{", '{"models": {}}', '{"version": 2, "models": {}}',
                                  '{"version": 1, "models": {"m": {"context_window": -1}}}'])
def test_a_bad_models_file_is_a_config_error(tmp_path, text):
    path = tmp_path / "models.json"
    path.write_text(text)
    with pytest.raises(ConfigError, match="cannot load model limits"):
        read_limits(path)
    with pytest.raises(ConfigError):
        read_limits(tmp_path / "missing.json")


def test_without_a_default_models_file_there_are_no_overrides(tmp_path, monkeypatch):
    monkeypatch.setattr("agent.model.client.DEFAULT_MODELS_PATH", tmp_path / "models.json")
    assert read_limits() == {}


def test_a_models_file_is_not_silently_ignored_beside_a_client(tmp_path):
    with pytest.raises(ValueError, match="models_path"):
        Agent.from_files(models_path=tmp_path / "models.json", client=ScriptedClient(lambda **kw: reply("ok")),
                         tools=[], system_prompt="")


# ---- following the model a hook routes to ----

class Route(Hook):
    def __init__(self, model):
        self.model = model

    def before_request(self, request):
        return replace(request, model=self.model)


def routed_client(windows, sent):
    """A model API that refuses any request past its model's window, as OpenRouter words it. `sent` records
    every request but summaries, refused ones too, so a test can tell one was checked before it was sent."""
    def respond(messages, model, **params):
        tokens = estimate_tokens(messages)
        if not is_summary_request(messages):
            sent.append((model, tokens))
        if tokens > windows[model]:
            raise status_error(400, f"This endpoint's maximum context length is {windows[model]} tokens. "
                                    f"However, you requested about {tokens} tokens")
        if is_summary_request(messages):
            return reply("Short summary.")
        return reply("ok", usage={"prompt_tokens": tokens, "completion_tokens": 1})
    return ScriptedClient(respond, windows=windows)


@pytest.mark.parametrize("streaming", [False, True])
def test_a_route_to_a_smaller_window_compacts_before_sending(streaming):
    sent = []
    client = routed_client({"big": 100000, "small": 1000}, sent)
    agent = Agent(model="big", hooks=[Route("small")], compact_at=0.8, client=client)
    session = long_session()
    if streaming:
        client._stream = lambda **kw: streamed(client._chat(**kw))
        events = list(agent.run_stream("next", session=session))
        result = events[-1]["result"]
    else:
        result = agent.run("next", session=session)
    assert result.content == "ok" and result.compacted
    assert sent and all(model == "small" and tokens <= 1000 for model, tokens in sent)


def test_a_refusal_that_states_no_window_compacts_for_the_routed_model():
    sent, windows = [], {"big": 100000, "small": 1000}

    def respond(messages, model, **params):
        tokens = 2 * estimate_tokens(messages)  # this provider counts twice what we estimate
        if tokens > windows[model]:  # worded as a provider behind a router does: the request's size alone
            raise status_error(400, f"you requested 16 output tokens and your prompt contains {tokens} input tokens")
        if is_summary_request(messages):
            return reply("Short summary.")
        sent.append(tokens)
        return reply("ok")
    session = JSONSession()
    session.add_items([{"role": "user", "content": "old " * 250}, {"role": "assistant", "content": "done " * 250}])
    agent = Agent(model="big", hooks=[Route("small")], client=ScriptedClient(respond, windows=windows))
    result = agent.run("next", session=session, compact_after_run=False)
    assert result.content == "ok" and result.compacted and sent and all(tokens <= 1000 for tokens in sent)


@pytest.mark.parametrize("refusal", [
    "The input (prompt + max_tokens) should not exceed max_num_tokens (1000).",
    "This model's maximum context length is 1000 tokens. However, you requested {tokens} tokens ({tokens} in the "
    "messages, 0 in the completion). Please reduce the length of the messages or completion.",  # vLLM
])
def test_a_refusal_that_states_the_window_compacts_to_it(refusal):
    sent = []

    def respond(messages, model, **params):
        tokens = estimate_tokens(messages)
        if tokens > 1000:
            raise status_error(400, refusal.format(tokens=tokens))
        if is_summary_request(messages):
            return reply("Short summary.")
        sent.append(tokens)
        return reply("ok")
    # The list says the model holds far more than the provider that answers accepts.
    agent = Agent(model="m", client=ScriptedClient(respond, windows={"m": 100000}))
    result = agent.run("next", session=long_session(), compact_after_run=False)
    assert result.content == "ok" and result.compacted and sent and all(tokens <= 1000 for tokens in sent)


def test_an_explicit_context_window_is_used_for_every_model_without_a_lookup():
    def no_lookup(model):
        pytest.fail("looked up a model's limits beside an explicit window")
    sent = []
    client = routed_client({"big": 100000, "small": 1000}, sent)
    client.limits = no_lookup
    agent = Agent(model="big", hooks=[Route("small")], context_window=1000, client=client)
    assert agent.run("next", session=long_session()).content == "ok"
    assert sent and all(tokens <= 1000 for _, tokens in sent)


# ---- refusals ----

@pytest.mark.parametrize("message, requested, window", [
    ("This endpoint's maximum context length is 8192 tokens. However, you requested about 9000 tokens", 9000, 8192),
    # vLLM, older and newer, then OpenAI
    ("This model's maximum context length is 16000 tokens. However, you requested 16126 tokens (16026 in the "
     "messages, 100 in the completion).", 16126, 16000),
    ("This model's maximum context length is 16000 tokens. However, your request has 16500 input tokens.", 16500, 16000),
    ("This model's maximum context length is 8192 tokens. However, your messages resulted in 9051 tokens.", 9051, 8192),
    ("This model's maximum context length is 8192 tokens", None, 8192),
    ("prompt is too long: 213462 tokens > 200000 maximum", 213462, 200000),  # Anthropic
    ("Your input exceeds the context window of this model", None, None),
    ("you requested 8 output tokens and your prompt contains 130000 input tokens", 130008, None),
    ("The input (prompt + max_tokens) should not exceed max_num_tokens (32768).", None, 32768),
])
def test_a_refusal_states_what_it_can(message, requested, window):
    error = context_limit_error(status_error(400, message))
    assert (error.requested, error.window) == (requested, window)


def test_an_error_inside_a_response_body_without_a_code_counts_as_a_refusal():
    # Some providers behind OpenRouter answer HTTP 200 with the error in the body.
    with pytest.raises(Exception) as raised:
        raise_error({"message": "should not exceed max_num_tokens (32768)"}, "{}")
    assert context_limit_error(raised.value).window == 32768


@pytest.mark.parametrize('streaming', [False, True])
def test_a_failure_partway_is_not_a_refusal_because_of_what_was_generated(streaming):
    # Sent whole, the body of a failed generation holds the text so far, which can read like anything.
    failure = {"message": "upstream provider disconnected"}
    text = "the prompt is too long"
    whole = {"choices": [{"index": 0, "finish_reason": "error", "error": failure,
                          "message": {"role": "assistant", "content": text}}]}
    chunks = [{"choices": [{"index": 0, "delta": {"content": text}}]},
              {"choices": [{"index": 0, "delta": {}, "finish_reason": "error", "error": failure}]}]
    lines = [line for chunk in chunks for line in ("data: " + json.dumps(chunk), "")] + ["data: [DONE]", ""]
    client = ScriptedClient(lambda **_: json.dumps(whole), stream=lambda **_: iter(lines))
    agent = Agent(model="m", client=client, compact_at=0.8, context_window=4000)
    with pytest.raises(APIStatusError, match="disconnected"):
        if streaming:
            list(agent.run_stream("next", session=long_session()))
        else:
            agent.run("next", session=long_session())


def test_a_rate_limit_is_not_a_refusal_for_size():
    assert context_limit_error(status_error(400, "rate limit: maximum context length is 1000 tokens")) is None


# ---- what follows the limits ----

def test_budget_routing_to_a_smaller_window_compacts_instead_of_stopping():
    sent = []
    client = routed_client({"big": 100000, "small": 1000}, sent)
    agent = Agent(model="big", hooks=[Budget(10**6, choose=lambda request: "small")], client=client)
    result = agent.run("next", session=long_session(), compact_after_run=False)
    assert result.content == "ok" and result.compacted
    assert sent and all(model == "small" and tokens <= 1000 for model, tokens in sent)


def test_a_route_is_checked_when_the_agents_own_model_has_no_known_window():
    sent = []
    client = routed_client({"unlisted": 10**9, "small": 1000}, sent)
    client._windows = {"small": 1000}.get  # the agent's model is not listed
    agent = Agent(model="unlisted", hooks=[Route("small")], client=client)
    result = agent.run("next", session=long_session(), compact_after_run=False)
    assert result.content == "ok" and result.compacted and all(tokens <= 1000 for _, tokens in sent)


def test_an_input_limit_narrows_a_larger_window():
    sent = []
    client = routed_client({"m": 1000}, sent)
    client.overrides = {"m": ModelLimits(window=100000, input=1000)}
    result = Agent(model="m", client=client).run("next", session=long_session(), compact_after_run=False)
    assert result.content == "ok" and result.compacted and all(tokens <= 1000 for _, tokens in sent)


def test_a_refusal_in_a_response_body_keeps_its_usage():
    def respond(messages, model, **params):
        return json.dumps({"error": {"message": "should not exceed max_num_tokens (100)"},
                           "usage": {"prompt_tokens": 50, "completion_tokens": 0}})
    agent = Agent(model="m", compact_at=None, client=ScriptedClient(respond))
    with pytest.raises(ContextLimitExceeded) as raised:
        agent.run("q")
    assert raised.value.run.usage == [{"prompt_tokens": 50, "completion_tokens": 0}]


@pytest.mark.parametrize('base, options', [(ScriptedClient, {"respond": lambda **_: reply("ok")}),
                                           (Client, {"limits": {"m": {"max_input": 9000, "max_output": 300}}})],
                         ids=['scripted', 'client'])
def test_a_subclass_that_only_overrides_context_window_is_still_asked(model_list, base, options):
    class Sized(base):
        def context_window(self, model):
            return 4000
    limits = client_limits(Sized(**options), "m")
    assert limits.window == 4000


def test_a_summary_asks_for_no_more_than_the_model_writes():
    asked = []

    def respond(messages, model, **params):
        if is_summary_request(messages):
            asked.append(params.get("max_tokens"))
            return reply("Short summary.")
        return reply("ok")
    client = ScriptedClient(respond, limits={"m": {"context_window": 4000, "max_output": 300}})
    agent = Agent(model="m", client=client)
    assert agent.compact(long_session())
    assert asked and all(tokens is not None and tokens <= 300 for tokens in asked)
