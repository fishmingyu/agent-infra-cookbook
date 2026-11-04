# Decision inference contracts

The [interactive probability lab](../../book/learn/decision-calibration.html)
uses authored labeled tickets to explore policy coverage, selective error,
multiclass Brier and top-label ECE. It compares native JSON shapes for the same
fixture, not vendor quality. Its calculations and payloads are checked against
the public Python encoders, parsers and policy evaluation.

Native typed-decision clients live in [agent/model/decisions.py](../../agent/model/decisions.py).
Host policy and offline probability evaluation live in
[agent/ext/decisions.py](../../agent/ext/decisions.py).
Read [Phase 17](../phase17-decisions.md) for the teaching path and executable example.

## Python API

| Interface | Contract |
| --- | --- |
| `Question(name, kind, instructions, choices={}, levels=())` | Trusted question configuration. Kind is predicate, choice or score. Choice needs at least two named options; score needs at least two distinct ordered levels. Names must be unique within a request. |
| `decision_request(provider, model, state, questions)` | Encode the common text-only subset into a native request dict; no network call. Provider is jev, pplx or openai. Empty model, empty questions, duplicate names or unsupported provider raise ValueError. |
| `parse_decision(text, provider, questions)` | Require every named answer exactly once, the expected type and a consistent full distribution. Return Decision, or raise a shared API/ExtractionError. |
| `DecisionClient(provider, model, api_key=None, endpoint=None, timeout=30, max_response_bytes=1000000, on_attempt=None)` | Explicit model; provider-specific credential and full endpoint defaults. HTTP(S) only, no embedded credentials or fragments; no redirects. Observer admission before dispatch; timeout bounds individual waits, not total elapsed time. |
| `client.decide(state, questions, cancel=None, on_response=None, on_attempt=None)` | One JSON POST with no automatic retry. Complete-body capture precedes accounting, validation and post-I/O cancellation; both capture and observation are attempted on failure. A per-call observer replaces the configured observer for that invocation; wrappers must delegate it. |
| `ChoicePolicy(min_probability=0.9, min_margin=0.2, fallback='review')` | Host configuration; select a validated choice only if its top probability and top-minus-runner-up margin pass. Ties and refusals abstain. No tool dispatch or permission change. |
| `evaluate_choices(samples, policy, bins=10)` | Nonempty labeled `(Answer, truth)` pairs; return counts, coverage, accuracy, selective error, Brier and ECE. Uses answered examples for calibration and all examples for coverage/accuracy. |
| `estimate_decision_input(body)` | Conservative native-body estimate, repeating shared evidence per question. No assumption of input sharing, tokenization or cache discounts. |

Question objects and caller-owned configuration must remain unchanged while a
request is in flight. The parser is the trust boundary for provider output;
the policy consumes validated Answer objects and does not type-check them again.

## Canonical result

The [durable decision journal](decision-results.md) admits a frozen native
request and captures each complete response before callbacks can stop its
caller. Compatible saved results can be reused without another model request;
missing responses require explicit bounded recovery. Native raw data retains
predicate/score label types, refusal, model names and unknown usage.

`Decision` retains the provider-reported `model` name, `answers` keyed by question
name, the provider's `usage` object or `None`, and `raw` JSON data. Missing usage
means unknown. Cache read/write tokens inside input usage must not be added a
second time to a provider's total. This module does not normalize billing units
or inject decision usage into a generative `Run`.

A returned name is not an attestation of the serving build. Perplexity's
[model-name contract](https://docs.perplexity.ai/docs/decisions/quickstart#model-names)
states that it echoes the requested name, and that retired version IDs may
route to replacement models. Record requested configuration and provider-reported
names separately from any independently verified serving-version evidence.

Each Answer has `name`, `kind`, `value`, `probabilities`, optional `confidence`
and `refused`. Predicate value is a float `P(true)`; choice value is a string;
score value is the probability-weighted expected integer level index. A refusal
has value `None` and an empty distribution. It cannot pass ChoicePolicy.

For choices and scores, probabilities must be finite numbers in `[0,1]`,
cover the entire declared answer space and sum to one within `1e-5` absolute
tolerance. A choice must be one of the most probable options; a score must
agree with the expected index within the same tolerance. Boolean values are
rejected where numeric probabilities or integer score labels are required.

## Provider mapping, reviewed 2026-11-04

### Jev / TypeSafe

`POST /v1/systemone` uses `state` and named `questions` objects. Predicate
questions become `type: noul`; choices use a criteria object mapping label to
description; score criteria are an ordered list. Responses use named answers,
`noul` for probability-of-true and probability objects for choices/scores.
Score probability keys are decimal strings on the wire and integer indices in
the canonical result.

The primary [System One API](https://docs.typesafe.ai/api/system-one),
[choice](https://docs.typesafe.ai/primitives/choice) and
[score](https://docs.typesafe.ai/primitives/score) references define these fields.
The [model page](https://docs.typesafe.ai/models) distinguishes versioned IDs
from moving aliases. Do not apply an alias's previous calibration indefinitely.
The cookbook does not implement Jev's Box, image assets or experimental headers.

### Perplexity / pplx-decider

`POST /v1/decisions` also uses `state`, named questions, `noul` and criteria.
Its result shape resembles TypeSafe's, but it remains a separately configured
provider, endpoint, credential and model family. A similar payload does not
establish identical calibration, model limits, caching or billing.

See the primary [quickstart](https://docs.perplexity.ai/docs/decisions/quickstart)
and [API reference](https://docs.perplexity.ai/api-reference/decisions-post).
This adapter covers the text-only request/response subset. It does not download
open weights, run a model server or claim that hosted and local serving agree.

### OpenAI / Decisions

`POST /v1/decisions` uses shared `input` and an array of questions. Each carries
`name` and `type`; predicates retain `type: predicate`. Choice uses a `choices`
array with values/descriptions; score uses a `levels` array. Answers are an
array with names, and option probabilities are arrays of value/probability
objects. The parser rejects duplicate names and labels before converting them
to canonical dicts. Individual answers can be refusals.

See the primary [Decisions guide](https://developers.openai.com/api/docs/guides/decisions)
and [create-decision reference](https://developers.openai.com/api/reference/resources/decisions/methods/create).
This API is separate from Responses structured output and Chat Completions
function calling. The cookbook preserves its separate transport contract.

## Failure and cancellation

Missing credentials or invalid endpoint settings raise ConfigError. HTTP and
connection failures use the shared APIError hierarchy. Malformed JSON, invalid
UTF-8, oversized bodies and incomplete or inconsistent answers raise
ExtractionError. When a parsed response has usage but invalid answers,
`error.partial['usage']` retains the known usage; no route is returned.

A cancellation before dispatch sends nothing. A cancellation observed after
the request prevents the result from releasing a workflow. It cannot establish
whether the provider billed the attempt. There is no implicit retry or
exactly-once API guarantee. A configured observer records any complete usage
before post-I/O cancellation withholds the result. It retains uncertainty when
the body cannot be read or usage is missing or invalid.
Cancellation is checked again after admission, immediately before HTTP. If that
check stops a request whose reservation was already marked active, the ledger
retains uncertainty for explicit host reconciliation. It does not invent a
provider zero-usage response.
Bounded or incompletely framed HTTP error bodies keep their original excerpt,
with explicit partial usage; a parseable prefix cannot release the reservation.

## Share native decision admission with chat

```python
from agent.ext.budget import TokenLedger
from agent.ext.decisions import estimate_decision_input
from agent.model.decisions import DecisionClient

ledger = TokenLedger('tokens.db', 'support-job', 50_000)
client = DecisionClient('pplx', 'pplx-decider-v1.2', on_attempt=ledger.observer(
    'pplx/route', estimate=estimate_decision_input, reserve_output=32,
))
```

Bind chat, summary and child clients to this same ledger scope. A separate
DecisionClient has a separate observer binding; passing a budgeted chat client
to Agent does not cover an unrelated decision call automatically.

The callback sees a copy of the native body, without credentials. Admission
failure prevents HTTP. Each admitted request is accounted once even when its
answers fail validation or a cancelled response is withheld. Valid usage in an
HTTP error body is charged; an unreadable response, missing usage or invalid
counts retain uncertainty. That uncertainty prevents the next chat or decision
request from using the same scope until trusted host reconciliation.

`estimate_decision_input` repeats the entire input and each question separately.
This is intentionally conservative: Perplexity documents repeated input for
independent Flash questions and split question groups; shared input can be
counted less often on other paths. The estimate does not infer grouping, cache
discounts, provider tokenization or currency. `reserve_output` is an extra
estimate, not a wire output-cap field. Actual input and output token counts are
recorded even when a provider's output pricing is zero. See the
[shared-ledger contract](shared-budget.md) and [offline HTTP example](../../examples/30_decision_budget.py).

The ledger persists admission and usage state, not complete decision outputs,
request reconstruction or workflow continuation. After a process crash, recover
the active receipt as uncertain; do not replay the API call merely because its
caller died. The separate [decision journal](decision-results.md) saves complete
native response bodies and validates recovered outputs. Its recovery never
settles or releases a token receipt; accounting reconciliation stays explicit.

## Evaluation boundaries

Brier uses the multiclass sum convention (0–2), not the mean across classes.
ECE groups top probabilities into `bins` equal-width intervals; a probability
of exactly one belongs to the last bin. Refusals have no synthetic uniform
distribution and are omitted from both metrics. Selective error is `None`
when zero predictions pass, so an all-review policy cannot report perfect
selective accuracy from an empty denominator.

The helper does not choose a threshold, construct confidence intervals,
calibrate a model or prove transfer to another traffic slice. A deployment
evaluation still needs held-out labels, sample counts, error costs, latency,
total usage and a frozen configuration. Native shape tests use local HTTP;
they do not contact a provider or compare live model quality.
