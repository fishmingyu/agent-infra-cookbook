"""No lesson: provided as it is, and kept only in the reference (agent_ref).

Host-owned choice policies and held-out probability evaluation.

A model proposes labels; this code selects a route without granting any tool authority.
Policy evaluation does not execute handlers. Apply ordinary capability checks and approval afterwards.
"""

from dataclasses import dataclass
import math

from agent.context.compaction_base import estimate_tokens
from agent.model.decisions import Answer


def estimate_decision_input(body: dict) -> int:
    """Estimate native text input conservatively by repeating shared evidence for each question.

    Accept a native decision request produced by decision_request(). Perplexity
    may charge repeated state for independent questions or groups; this estimate
    assumes no input sharing for any provider. It is not a provider tokenizer,
    an output cap, a cache discount or a currency estimate.
    """
    questions = body['questions']
    parts = ({name: question} for name, question in questions.items()) if isinstance(questions, dict) else (
        [question] for question in questions)
    return sum(estimate_tokens([{**body, 'questions': part}]) for part in parts)


@dataclass(frozen=True)
class ChoicePolicy:
    """Route a validated choice only when its top probability and lead over the runner-up meet both limits.

    A refusal, low probability, small margin or a tie returns `fallback`. Thresholds are application
    configuration fitted on held-out labels, not the provider's confidence field. No action is performed.
    """

    min_probability: float = 0.9
    min_margin: float = 0.2
    fallback: str = 'review'

    def __post_init__(self):
        if any(not math.isfinite(v) or not 0 <= v <= 1 for v in (self.min_probability, self.min_margin)):
            raise ValueError('probability and margin thresholds must be in [0, 1]')

    def accepts(self, answer: Answer) -> bool:
        """Whether this validated choice passes the policy; other question kinds raise ValueError."""
        if answer.kind != 'choice':
            raise ValueError('a choice policy needs a choice answer')
        if answer.refused:
            return False
        first, second = sorted(answer.probabilities.values(), reverse=True)[:2]
        return first > second and first >= self.min_probability and first - second >= self.min_margin

    def select(self, answer: Answer) -> str:
        """Return the selected label or fallback; thresholds never convert refusal into an action."""
        return answer.value if self.accepts(answer) else self.fallback


def evaluate_choices(samples: list[tuple[Answer, str]], policy: ChoicePolicy, *, bins: int = 10) -> dict:
    """Evaluate labeled, validated choice answers: coverage, selective error, multiclass Brier and top-label ECE.

    Refusals reduce coverage and count as incorrect overall, but have no invented probabilities: Brier and
    ECE use answered samples only and return None when none exist. Brier is the sum of squared errors over
    classes, averaged over examples (range 0–2). ECE uses equal-width top-probability bins. Empty samples
    and unknown true labels raise ValueError. This measures a dataset; it does not establish live quality.
    """
    if not samples or bins < 1:
        raise ValueError('evaluation needs labeled samples and positive bin count')
    accepted = errors = correct = answered = 0
    brier = 0.0
    buckets = [[] for _ in range(bins)]
    for answer, expected in samples:
        admitted = policy.accepts(answer)
        accepted += admitted
        if answer.refused:
            continue
        if expected not in answer.probabilities:
            raise ValueError('expected label is outside the answer space')
        answered += 1
        hit = answer.value == expected
        correct += hit
        errors += admitted and not hit
        top = max(answer.probabilities.values())
        buckets[min(int(top * bins), bins - 1)].append((top, hit))
        brier += sum((p - (label == expected)) ** 2 for label, p in answer.probabilities.items())
    ece = (sum(abs(sum(p for p, _ in rows) - sum(hit for _, hit in rows)) for rows in buckets) / answered
           if answered else None)
    return {'samples': len(samples), 'answered': answered, 'accepted': accepted,
            'coverage': accepted / len(samples), 'accuracy': correct / len(samples),
            'selective_error': errors / accepted if accepted else None,
            'brier': brier / answered if answered else None, 'ece': ece}
