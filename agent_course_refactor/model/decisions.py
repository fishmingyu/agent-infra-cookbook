"""Provided.

Native typed decisions over text, independent of the generative chat loop.

The three providers have different wire formats. Questions describe a closed answer space;
parsing requires every named answer, the complete distribution and consistent selected values.
Refusal is an answer, not permission to execute anything. Raw responses and usage remain available.
"""

from dataclasses import dataclass, field
import json
import math
import os
from typing import Callable, Iterable
from urllib.parse import urlsplit
from agent.errors import APIConnectionError, Cancelled, ConfigError, ExtractionError
from agent.http import USER_AGENT, BoundedRequest, opener, translate_errors
from agent.model.attempts import AttemptObserver, observed_call, observer_series
from agent.model.extract import check_error


@dataclass(frozen=True)
class Question:
    """A named predicate, choice or ordinal score; labels and descriptions are trusted application configuration.

    Choice uses `choices`; score uses ordered `levels`, whose numeric values start at zero.
    Unsupported or ambiguous configurations raise ValueError before sending a request.
    """

    name: str
    kind: str
    instructions: str
    choices: dict[str, str] = field(default_factory=dict)
    levels: tuple[str, ...] = ()

    def __post_init__(self):
        if not self.name or not self.instructions or self.kind not in ('predicate', 'choice', 'score'):
            raise ValueError('a question needs a name, instructions and a supported kind')
        if self.kind == 'choice':
            if len(self.choices) < 2 or any(not key for key in self.choices) or self.levels:
                raise ValueError('choice needs at least two named options and no score levels')
        elif self.choices or (self.kind == 'predicate' and self.levels):
            raise ValueError('criteria do not match the question kind')
        if self.kind == 'score' and (len(self.levels) < 2 or len(set(self.levels)) != len(self.levels)):
            raise ValueError('score needs at least two distinct ordered levels')


@dataclass(frozen=True)
class Answer:
    """Validated result: predicate value is P(true), choice is a label, score is an expected level index.

    `probabilities` uses true/false for predicates, labels for choices and integer indices for scores.
    Provider confidence stays separate. A refused answer has no value, distribution or confidence.
    """

    name: str
    kind: str
    value: float | str | None
    probabilities: dict
    confidence: float | None = None
    refused: bool = False


@dataclass
class Decision:
    """Named answers, provider-reported model name, unmodified usage and raw data; not build attestation."""

    model: str
    answers: dict[str, Answer]
    usage: dict | None
    raw: dict


PROVIDERS = {
    'jev': ('https://api.typesafe.ai/v1/systemone', 'TYPESAFE_API_KEY'),
    'pplx': ('https://api.perplexity.ai/v1/decisions', 'PERPLEXITY_API_KEY'),
    'openai': ('https://api.openai.com/v1/decisions', 'OPENAI_API_KEY'),
}


def decision_request(provider: str, model: str, state: str, questions: Iterable[Question]) -> dict:
    """Encode text and named questions for one provider. Duplicate names or unknown providers raise ValueError.

    This common subset accepts text, string choice labels and ordinal scores; it has no images or Box type.
    """
    if provider not in PROVIDERS:
        raise ValueError('unknown decision provider')
    questions = list(questions)
    if not model or not questions or len({q.name for q in questions}) != len(questions):
        raise ValueError('a decision needs a model and distinct named questions')
    if provider == 'openai':
        encoded = []
        for q in questions:
            item = {'name': q.name, 'type': q.kind, 'instructions': q.instructions}
            if q.kind == 'choice':
                item['choices'] = [{'value': key, 'description': value} for key, value in q.choices.items()]
            elif q.kind == 'score':
                item['levels'] = [{'label': label, 'description': label} for label in q.levels]
            encoded.append(item)
        return {'model': model, 'input': state, 'questions': encoded}
    encoded = {}
    for q in questions:
        item = {'type': 'noul' if q.kind == 'predicate' else q.kind, 'instructions': q.instructions}
        if q.kind == 'choice':
            item['criteria'] = dict(q.choices)
        elif q.kind == 'score':
            item['criteria'] = list(q.levels)
        encoded[q.name] = item
    return {'model': model, 'state': state, 'questions': encoded}


def _number(value, what, *, probability=False):
    try:
        valid = type(value) in (int, float) and math.isfinite(value)
    except OverflowError:
        valid = False
    if not valid or (probability and not 0 <= value <= 1):
        raise ExtractionError(f'{what} must be a finite number' + (' in [0, 1]' if probability else ''))
    return float(value)


def _answer(provider, q, item):
    if not isinstance(item, dict):
        raise ExtractionError(f'{q.name}: answer must be an object')
    if item.get('type') == 'refusal':
        return Answer(q.name, q.kind, None, {}, refused=True)
    kind = 'predicate' if item.get('type') == 'noul' else item.get('type')
    if kind != q.kind:
        raise ExtractionError(f'{q.name}: answer type does not match the question')
    if kind == 'predicate':
        p = _number(item.get('probability' if provider == 'openai' else 'noul'), q.name, probability=True)
        return Answer(q.name, kind, p, {True: p, False: 1 - p})
    labels = list(q.choices) if kind == 'choice' else list(range(len(q.levels)))
    distribution = item.get('probabilities')
    if provider == 'openai':
        if not isinstance(distribution, list) or any(not isinstance(p, dict) for p in distribution):
            raise ExtractionError(f'{q.name}: expected a probability array')
        values = [p.get('value') for p in distribution]
        if len(values) != len(labels) or any(type(v) is not type(labels[0]) for v in values):
            raise ExtractionError(f'{q.name}: probability labels do not match')
        if len(set(values)) != len(values):
            raise ExtractionError(f'{q.name}: duplicate probability labels')
        distribution = {p['value']: p.get('probability') for p in distribution}
    else:
        expected = {str(label) for label in labels}
        if not isinstance(distribution, dict) or set(distribution) != expected:
            raise ExtractionError(f'{q.name}: probability labels do not match')
        distribution = {label: distribution[str(label)] for label in labels}
    if set(distribution) != set(labels):
        raise ExtractionError(f'{q.name}: probability labels do not match')
    probabilities = {label: _number(distribution[label], q.name, probability=True) for label in labels}
    if not math.isclose(sum(probabilities.values()), 1, abs_tol=1e-5):
        raise ExtractionError(f'{q.name}: probabilities must sum to one')
    confidence = item.get('confidence')
    if confidence is not None:
        confidence = _number(confidence, f'{q.name}.confidence', probability=True)
    value = item.get(kind)
    if kind == 'choice':
        if not isinstance(value, str) or value not in probabilities:
            raise ExtractionError(f'{q.name}: choice is outside the answer space')
        if probabilities[value] != max(probabilities.values()):
            raise ExtractionError(f'{q.name}: choice is not a most likely option')
    else:
        value = _number(value, q.name)
        expected = sum(label * probability for label, probability in probabilities.items())
        if not math.isclose(value, expected, abs_tol=1e-5):
            raise ExtractionError(f'{q.name}: score disagrees with its distribution')
    return Answer(q.name, kind, value, probabilities, confidence)


def _unique_object(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ExtractionError('duplicate JSON key in decision response')
        result[key] = value
    return result


def parse_decision(text: str, provider: str, questions: Iterable[Question]) -> Decision:
    """Validate a complete native response or raise ExtractionError, retaining known usage in `error.partial`.

    Missing, extra, duplicate, wrongly typed or inconsistent answers are rejected as a whole.
    An API error uses the shared error hierarchy. Missing usage remains unknown, never zero.
    """
    if provider not in PROVIDERS:
        raise ValueError('unknown decision provider')
    try:
        data = json.loads(text, object_pairs_hook=_unique_object)
    except (ValueError, RecursionError):
        raise ExtractionError('decision response must be valid JSON without excessive nesting') from None
    if not isinstance(data, dict):
        raise ExtractionError('decision response must be a JSON object')
    check_error(data, text)
    try:
        questions = list(questions)
        answers = data.get('answers')
        if provider == 'openai':
            if not isinstance(answers, list) or any(not isinstance(a, dict) for a in answers):
                raise ExtractionError('expected named decision answers')
            names = [a.get('name') for a in answers]
            if any(not isinstance(name, str) for name in names) or len(set(names)) != len(names):
                raise ExtractionError('answers need distinct names')
            answers = dict(zip(names, answers))
        if not isinstance(answers, dict) or set(answers) != {q.name for q in questions}:
            raise ExtractionError('answer names do not match the questions')
        if not isinstance(data.get('model'), str) or not data['model']:
            raise ExtractionError('decision response needs the answering model')
        usage = data.get('usage')
        if usage is not None and not isinstance(usage, dict):
            raise ExtractionError('usage must be an object or absent')
        return Decision(data['model'], {q.name: _answer(provider, q, answers[q.name]) for q in questions}, usage, data)
    except ExtractionError as error:
        if isinstance(data.get('usage'), dict):
            error.partial = {'usage': data['usage']}
        raise


class DecisionClient:
    """Send one text-only decision request over HTTP; no automatic retries or streaming.

    `provider` is jev, pplx or openai; `model` records the requested configuration.
    Serving-version guarantees depend on the provider; a returned name may only echo the requested alias.
    `endpoint` overrides the full URL, including its path. Authentication uses the provider's environment
    variable unless `api_key` is given. Redirects are refused. API/parse failures use shared APIError types.
    A cancel event is checked before and after I/O; it cannot abort a blocked socket before its timeout.
    `on_attempt` admits the native body before dispatch and records response usage
    before answer validation or post-I/O cancellation. It sees no authentication key.
    """

    def __init__(self, provider: str, model: str, *, api_key: str | None = None, endpoint: str | None = None,
                 timeout: float = 30, max_response_bytes: int = 1_000_000,
                 on_attempt: AttemptObserver | None = None):
        if provider not in PROVIDERS:
            raise ValueError('unknown decision provider')
        if not model or not math.isfinite(timeout) or timeout <= 0 or max_response_bytes < 1:
            raise ValueError('model, positive timeout and response limit are required')
        self.provider, self.model, self.api_key = provider, model, api_key
        self.endpoint = endpoint or PROVIDERS[provider][0]
        url = urlsplit(self.endpoint)
        if url.scheme not in ('http', 'https') or not url.netloc or url.username or url.password or url.fragment:
            raise ConfigError('decision endpoint must be an HTTP(S) URL without credentials or a fragment')
        self.timeout, self.max_response_bytes = timeout, max_response_bytes
        self.on_attempt = on_attempt

    def decide(self, state: str, questions: Iterable[Question], *, cancel=None,
               on_response: Callable[[str], None] | None = None,
               on_attempt: AttemptObserver | None = None) -> Decision:
        """Evaluate the questions together; cancellation raises Cancelled and never fabricates an answer.

        The returned Decision owns response usage. An observer accounts even a
        cancelled or unusable response independently of generative Run usage.
        Missing or incomplete usage must not be treated as zero by the observer.
        on_response captures the complete UTF-8 body before accounting, parsing and post-I/O cancellation.
        Capture and accounting are independent: both run even when one fails, and the first failure propagates.
        A per-call on_attempt replaces the configured observer for this invocation; wrappers must delegate
        the configured observer to preserve its allowance/evidence policy. Neither hook changes a shared client.
        """
        questions = list(questions)
        body = decision_request(self.provider, self.model, state, questions)
        key = (self.api_key if self.api_key is not None else os.environ.get(PROVIDERS[self.provider][1], '')).strip()
        if not key:
            raise ConfigError(f'{PROVIDERS[self.provider][1]} is not set')
        if cancel is not None and cancel.is_set():
            raise Cancelled('cancelled before a decision request')
        request = BoundedRequest(self.endpoint, data=json.dumps(body, allow_nan=False).encode(), method='POST',
            max_error_bytes=self.max_response_bytes,
            headers={'Authorization': f'Bearer {key}', 'Content-Type': 'application/json', 'User-Agent': USER_AGENT})
        http_status = None
        def dispatch():
            nonlocal http_status
            if cancel is not None and cancel.is_set():
                raise Cancelled('cancelled before decision I/O after admission; reconcile the reservation')
            with (
                translate_errors(max_error_bytes=self.max_response_bytes),
                opener.open(request, timeout=self.timeout) as r,
            ):
                http_status = getattr(r, 'status', None)
                raw = r.read(self.max_response_bytes + 1)
                remaining = r.length
            if len(raw) > self.max_response_bytes:
                raise ExtractionError('decision response exceeds the byte limit')
            if remaining:
                raise APIConnectionError('decision response ended before its promised Content-Length')
            try:
                return raw.decode('utf-8')
            except UnicodeDecodeError:
                raise ExtractionError('decision response is not UTF-8') from None

        observer = self.on_attempt if on_attempt is None else on_attempt
        sent = json.loads(request.data) if observer is not None else body
        raw = observed_call(dispatch, sent, observer_series(observer), status=lambda: http_status,
                            on_response=on_response)
        result = parse_decision(raw, self.provider, questions)
        if cancel is not None and cancel.is_set():
            raise Cancelled('cancelled after a decision request; reconcile the billed attempt')
        return result
