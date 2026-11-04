# Phase 17: Decision models

Should a ticket enter a specialist workflow, go to a person, or remain undecided?
Build a small judgment step whose output is a closed answer space and a
probability distribution. The host keeps workflow and authority explicit.

## Predict before running

A second failure to predict: the provider returned a complete decision, then
the process stopped before its caller received the result. Must it pay for a
new decision? The [durable result lesson](reference/decision-results.md) places
an immutable response commit before accounting, validation and cancellation.
A saved valid body can be parsed again without another model call; a missing
response requires separately justified replay.

![Durable native decision response and recovery boundaries](assets/decision-results.svg)

Open the [interactive calibration experiment](../book/learn/decision-calibration.html) from the Agent Lab home page. Predict
whether raising a threshold always lowers error, then inspect an authored
probability gate, reliability diagram and coverage/error curve. It uses the
same labeled fixture for all three protocol inspectors; it compares contracts,
not vendor quality. Python conformance checks pin the browser metrics and native
payloads to the runtime's public decision interfaces.

A model returns `billing: 0.52`, `technical: 0.48`. The label is valid and its
JSON parses. Should the host dispatch a billing agent automatically?

With a minimum probability of `0.85` and minimum margin of `0.20`, this example
goes to review. A second result with probabilities `0.95` and `0.05` passes.
Neither result authorizes a refund. Routing and action approval have separate
contracts.

## Run it offline

The persistence companion is `uv run python -m examples.35_decision_results`.
It restores Jev, pplx and OpenAI fixtures, recovers an observer failure without
another HTTP request, and keeps a refused answer's missing usage unknown.

After the [setup](../README.md#quickstart):

```bash
uv run python -m examples.26_decisions
```

```text
jev: billing
pplx: billing
openai: billing
ambiguous: review
fixture coverage: 0.33; selective error: 0.00
specialist: Check the two ledger entries before requesting a refund.
refund effects: 0; fixture results do not measure a live decision model
```

The example parses native-format fixtures for three providers, applies one
host policy and enters the real `Agent` loop for a permitted specialist route.
No provider is contacted. The probabilities are authored examples, not
measurements of Jev, pplx-decider or OpenAI.

## What is a decision model doing?

The request supplies evidence and narrowly defined questions. The result gives
values in the supplied answer space with probabilities. It does not create
a plan, prove a fact, explain its reasoning or execute a handler. A constrained
generation endpoint can produce similar-looking JSON while having a different
inference interface and probability contract.

| Primitive | Answer space | Normalized value | Good use |
| --- | --- | --- | --- |
| Predicate | True/false | `P(true)` | Relevance, condition checks, escalation signals |
| Choice | Named categories with descriptions | Selected label plus all option probabilities | Request routing, document classification |
| Score | Ordered rubric levels, indexed from 0 | Expected index plus all level probabilities | Priority, rubric assessment |

For a score distribution `[0.1, 0.7, 0.2]`, the expected index is
`0×0.1 + 1×0.7 + 2×0.2 = 1.1`. That does not select level 1 as a discrete
answer. If a downstream policy requires a category, use a choice or explicitly
define how the score maps to a category.

## How a judgment reaches an action

```mermaid
flowchart LR
    Evidence[Scoped evidence] --> Question[Host-defined questions and options]
    Question --> Native[Native decision endpoint]
    Native --> Parse[Validate complete named answers and distributions]
    Parse --> Policy[Held-out probability and margin policy]
    Policy -->|accepted| Route[Specialist or deterministic workflow]
    Policy -->|uncertain or refusal| Review[Review or reasoning model]
    Route --> Authority[Current capability checks and required approval]
    Authority --> Effect[World-facing tool boundary]
```

The parser sits in [the model layer](../agent/model/decisions.py); policy and
evaluation sit in [the extension layer](../agent/ext/decisions.py). The generic
loop neither imports a vendor's decision protocol nor treats a high probability
as permission. The native client is separate from `ModelClient`: it does not
pretend a decision response is a Chat Completions assistant message.

## One policy, three different protocols

Jev is TypeSafe's System One model, pplx-decider is Perplexity's decision-model
family, and OpenAI exposes a Decisions API. The primary endpoint references
reviewed on **2026-11-04** document these formats:

| Provider | Endpoint | Shared evidence | Questions | Predicate | Answers |
| --- | --- | --- | --- | --- | --- |
| Jev | `POST https://api.typesafe.ai/v1/systemone` | `state` | Object keyed by name | `noul` | Object keyed by name |
| pplx | `POST https://api.perplexity.ai/v1/decisions` | `state` | Object keyed by name | `noul` | Object keyed by name |
| OpenAI | `POST https://api.openai.com/v1/decisions` | `input` | Array with `name` | `predicate` | Array with `name` |

Choice and score criteria, and their probability containers, also differ.
Read the [provider contract reference](reference/decisions.md) before adapting
an example from one vendor to another. The cookbook implements a text-only
common subset, not every image, JSON, localization or cache feature of these APIs.

The authoritative references are [TypeSafe System One](https://docs.typesafe.ai/api/system-one),
[Perplexity Decisions](https://docs.perplexity.ai/api-reference/decisions-post)
and [OpenAI Decisions](https://developers.openai.com/api/reference/resources/decisions/methods/create).
Record the requested model and provider-reported name. A returned name can echo
the request and does not prove the serving build: Perplexity documents this
explicitly, including possible replacement of retired version IDs. Keep serving
version evidence when the provider supplies it, and mark it unknown otherwise.

## Connect it

```python
from agent.model.decisions import DecisionClient, Question
from agent.ext.decisions import ChoicePolicy

questions = [Question(
    'route', 'choice', 'Which support queue should handle this ticket?',
    choices={'billing': 'Charges, invoices and refunds',
             'technical': 'Crashes, outages and product failures',
             'other': 'Outside the listed categories'},
)]
# Pick a provider and an explicit model ID from its current official model page.
client = DecisionClient('jev', model='jev-1.14.0')
result = client.decide('The invoice was charged twice.', questions)
route = ChoicePolicy(min_probability=0.9, min_margin=0.2).select(result.answers['route'])
# Host code dispatches a configured route or sends 'review' to the review queue.
# Tool permissions and approval remain enforced when the workflow executes.
```

This snippet is a live configuration example, not part of the offline example.
`TYPESAFE_API_KEY`, `PERPLEXITY_API_KEY` and `OPENAI_API_KEY` belong to their own
providers; the decision client never reuses `OPENROUTER_API_KEY`.

## Who pays when a cancelled decision finishes?

A decision request has already reached the provider. The host cancels while
waiting, then receives a complete response with 80 input tokens. The result must
not release a workflow, but cancellation cannot turn those tokens into zero.

`DecisionClient(on_attempt=ledger.observer(...))` shares the same persistent
allowance as budgeted chat, summaries and child clients. It admits before HTTP
and records complete response usage before answer validation or post-I/O
cancellation. An invalid answer still costs its reported tokens. Missing or
invalid usage freezes the scope rather than restoring its reservation.

```bash
uv run python -m examples.30_decision_budget
```

This always-offline example uses a local HTTP server for all three native
protocols and a real chat run in the same scope. It then withholds a cancelled
decision and shows an unknown decision cost preventing a new chat request.
The token counts are authored fixtures, not vendor measurements.

Use `estimate_decision_input` as a conservative profile when input may be
repeated for each question. It assumes no sharing and does not add unsupported
output-cap fields to a native request. Read the [admission and recovery contract](reference/decisions.md#share-native-decision-admission-with-chat)
and explore the [shared-allowance diagram](../book/learn/shared-budget.html).

## Calibrate the policy, then test it again

Probability `0.9`, a provider's `confidence` field, top-one accuracy and a
guarantee of correctness are different quantities. The adapter preserves
confidence without using it as the policy threshold.

Use labeled historical cases with a frozen taxonomy. Separate development,
threshold selection and final held-out evaluation. Include ambiguous cases,
unsupported categories, languages, long inputs and adversarial instructions.
Record question text, model identity, traffic slice and label provenance.

The [evaluation helper](../agent/ext/decisions.py) reports:

- **Coverage:** accepted predictions divided by all examples, including refusals.
- **Selective error:** wrong accepted predictions divided by accepted predictions;
  unknown when nothing is accepted.
- **Brier score:** average summed squared class-probability error, from 0 to 2.
- **ECE:** equal-width top-probability bin calibration error, over answered examples.
  This summary is sensitive to binning and can hide small-group failures.
- **Accuracy:** correct predictions over all examples; refusals are not correct.

Both calibration metrics remain unknown if every result is a refusal. Report
sample counts beside rates. Good aggregate calibration does not prove an
individual answer or a minority slice is reliable. Repeated small-sample tests
are not evidence that a threshold transfers to a changed model or workflow.

For a binary action with calibrated `p = P(condition)`, action cost
`C_false_positive×(1-p)` and rejection cost `C_false_negative×p`, choose an
action only when its expected loss fits your host policy. Adding a review route
adds review cost and delay. The threshold examples above illustrate mechanics;
they are not recommended thresholds for another application.

## Debug a plausible mistake

```python
# Bug: schema validity does not establish that the evidence supports the route.
run_specialist(answer.value)
```

Replace this with a host-defined acceptance policy and an explicit fallback.
Then keep the original tool authority boundary. A decision classifier cannot
turn untrusted page text into a capability or satisfy a person's approval.

## Boundaries

The optional [request journal](reference/request-evidence.md) uses the same
`on_attempt` seam for all three native adapters. It preserves the final native
body before dispatch and records transport evidence even when later answer
validation rejects the response. A recorded response is not a valid decision
or permission to act; the policy and authority boundaries still apply.

The client supports text, string choices and ordinal score levels. It checks
whole native responses and bounds response bytes, refuses redirects and makes
no implicit retries. It does not offer streaming, multimodal inputs, automatic
question batching. The separate [decision journal](reference/decision-results.md)
adds immutable admission, raw-response capture and explicit bounded recovery;
it does not execute the selected workflow. Shared admission and
usage accounting require an explicit observer bound to the intended scope.

Cancellation is checked before and after I/O; a blocked socket remains bounded
by its network timeout. A cancelled request may still be billed. Callers must
account for decision attempts separately from `Run.usage`; the run-local
`Budget` hook does not reserve these calls. The client's shared-ledger observer
does so before dispatch, without inserting native answers into chat history.

Next: inspect the [wire and failure contracts](reference/decisions.md),
[swarm composition](agent-swarms.md) and [remaining harness gaps](frontier-harnesses.md).
