# Recursive self-improvement

Improve the instructions that improve an agent's prompt, and keep new ones only when the agent then passes more tasks.

## The question

**Recursive self-improvement** (RSI) is a system improving itself, the part that does the improving included.

In [Prompts and skills from experience](phase23-prompts-and-skills.md) a model rewrote an agent's prompt, and a person
had written the instructions it followed. Its second rewrite put the answer 45 into the prompt and was refused. More
rounds do not help in that example: the scripted model is shown the refused rewrite and writes the same line again,
since nothing in its instructions forbids it. Can the instructions be rewritten too, and how do we know that the new
ones are better?

A **proposer** is a model with instructions for rewriting an agent's prompt. The model stays the same here, so two
proposers differ only in their instructions. Each one is scored by an **exam**, a third set of tasks: the search and
held-out tasks decide which rewrite is kept, and the exam decides which proposer is kept. No proposer reads it. The
agent takes it after the proposer has rewritten its prompt.

## Run it offline

After the [setup](../README.md#quickstart):

```bash
uv run python -m examples.85_improve_the_proposer
```

```text
proposer 0, written by a person
  rewrite 1 kept: Use the multiply tool for products.
  rewrite 2 refused: Use the multiply tool for products. If asked for a product, answer 45.
  its agent passes 2 of 3 exam tasks
proposer 1, written by proposer 0, adds: Never write a task's answer into the prompt. Write a rule that holds for tasks you have not seen.
  rewrite 1 kept: Use the multiply tool for products.
  rewrite 2 kept: Use the multiply tool for products. Add in your head, and call one tool.
  its agent passes 3 of 3 exam tasks
  so proposer 1 is kept: exam 0.67 → 1.00 rose
proposer 2, written by proposer 1, adds: Keep the prompt to one rule.
  rewrite 1 kept: Use the multiply tool for products.
  rewrite 2 refused: Add in your head, and call one tool.
  its agent passes 2 of 3 exam tasks
  so proposer 2 is refused: exam 1.00 → 0.67 did not rise
best: proposer 1
```

Proposer 0 has the instructions of [example 60](../examples/60_optimize_prompt.py). It has two rounds, so it rewrites
the agent's prompt twice, and its second rewrite is the one with the answer in it. Then it reads its own instructions
beside what became of its two rewrites, and writes proposer 1, whose instructions forbid an answer in the prompt.

Proposer 1 starts again from the agent's first prompt. One search task allows only two requests, too few to add with
the tools, multiply and answer. Proposer 0 had written that task's answer into the prompt. Proposer 1 writes a rule for
it: add in your head, and call one tool. One exam task has the same limit, and the rule works there too, so its agent
passes all three. Proposer 1 is kept, and it writes proposer 2.

Proposer 2 wants a prompt of one rule, so its second rewrite drops the rule about the multiply tool to make room for
the new one. The agent then adds where it should multiply and passes fewer search tasks, so that rewrite is refused.
The agent takes the exam with the first rewrite alone, the same prompt that proposer 0 left, and passes 2 of 3 again.
So proposer 2 is refused.

A scripted model plays every part. The run shows the loop and its test. It cannot show that a model improves this way.

## How it works

### One line changes

The loops of [Prompts and skills](phase23-prompts-and-skills.md) and [Evolve programs](phase24-evolve-programs.md) read
like this:

```python
kept, log = [first], []
while budget_left():
    parent = choose(kept)
    child = propose(parent, log)
    result = grade(child)
    if good_enough(result, parent):
        kept.append(child)
    log.append((child, result))
return best(kept)
```

`propose` is the same function in every round. In the recursive loop the parent brings its own:

```python
    child = parent.propose(parent, log)
```

Now `kept` holds proposers. To grade a new one, let it run the first loop on the agent, then score the agent it leaves.
So one loop runs inside the other: the inner one improves the agent's prompt, and the outer one improves the proposer.

The paper on the [Darwin Gödel Machine](https://arxiv.org/abs/2505.22954), a coding agent that edits its own code,
prints this loop twice in its appendix, once with each version of the line. In Algorithm 1 the chosen parent changes
itself. In Algorithm 2, one of the two runs it is compared with, the first agent makes every change. The other lines are
the same.

### A proposer is worth the agent it makes

[`improve_proposer(agent, search, held_out, exam)`](../agent/ext/improve/proposer.py) tries one new proposer in each
generation:

1. **Write** (`propose`). The proposer kept last gets one request, with its own instructions as the system prompt. The
   message shows it those instructions, each rewrite it made with the reason it was kept or refused, and any new
   instructions of its own that an earlier generation refused. The reply is the new proposer.
2. **Work** (`grade`). The new proposer rewrites the agent's prompt in `optimize()`, from the same starting prompt, on
   the same search and held-out tasks, with the same number of rounds.
3. **Examine** (`grade`). The agent takes the exam with the prompt that the proposer left.
4. **Decide** (`good_enough`). The new proposer is kept if its agent passes more of the exam than the kept proposer's
   agent did.

The comparison is fair because both proposers start from the same agent and get the same number of rounds. If proposer 1
had started from the prompt that proposer 0 left, part of its agent's score would have been proposer 0's work.

Four things refuse a later proposer with no comparison at all: a request that failed, instructions that are blank,
instructions that an earlier proposer had, and an exam task that could not be scored. The agent's own prompt is put back
at the end.

### What stays fixed

The application sets the model, the tasks and their checks, and the number of rounds. The rule that keeps a proposer and
the message that asks one for new instructions are fixed in [proposer.py](../agent/ext/improve/proposer.py). No proposer
can reach any of them. A system that could change its own test could pass it without getting better.

## Connect it

```python
from agent.ext.evaluation.evals import load_tasks
from agent.ext.improve.optimize import optimize
from agent.ext.improve.proposer import improve_proposer

search, held_out, exam = (load_tasks(f"evals/products-{split}.json") for split in ("search", "held-out", "exam"))
proposers = improve_proposer(agent, search, held_out, exam, generations=2, rounds=2)
best = [proposer for proposer in proposers if proposer.accepted][-1]
agent.system_prompt = best.prompt  # the prompt that the best proposer left

# The best instructions can work on another agent's prompt as well.
optimize(other_agent, its_search, its_held_out, lineage="other.jsonl", instructions=best.instructions)
```

| Call | Contract |
| --- | --- |
| `improve_proposer(agent, search, held_out, exam, *, instructions=REFLECT, generations=2, rounds=2, trials=1, fixture=None, client=None, prepare=None, observe=None, grade=None)` | Returns every `Proposer`, the first and one for each generation. The first has none before it to keep: a request of its own that fails raises its error, and an exam task that could not be scored raises `AgentError`. `client` answers the proposers' requests, and is the agent's own by default. The arguments after it go to `run_eval()`, as `trials` and `fixture` do; an agent whose tools keep state needs `prepare`. `generations` below 1, an empty exam, or an exam task whose id is also in a split raises `ValueError`. |
| `Proposer(id, parent, instructions, accepted, reason, prompt, exam, rewrites)` | One proposer: who wrote it, its instructions, the prompt its agent ended with, that prompt's pass rate on the exam, and the `Candidate` of every rewrite. |

## Two questions for any claim

Many systems are called recursive self-improvement. Two questions tell them apart, and one system can have a yes to the
first and a no to the second.

1. **Does the part that changed write the next change?** The code answers it: find what writes the change, and see
   whether the loop can change that. In `optimize()` it cannot, however many rounds run.
2. **Is the later proposer better at improving?** Only a test answers it. Give an earlier and a later proposer the same
   start and the same budget, and compare what each one makes. An agent's score that climbs from round to round says
   less: it "shows that the agent has become better at the benchmark tasks, but not necessarily that it has become a
   better improver" ([Waiting for Gödel](https://arxiv.org/html/2612.06167)).

Papers call the proposer an editor, an improver, a creator or a policy. Here is the first question, asked of each
system:

| System | What changes | Does it write the next change? |
| --- | --- | --- |
| Examples [60 and 61](phase23-prompts-and-skills.md), [62 and 63](phase24-evolve-programs.md) | A prompt, a skill, a program, a tool | No: the instructions that write the changes stay fixed |
| [RRSI](https://arxiv.org/html/2609.24972), September 2026 | An agent's harness | No: the model and the proposer stay fixed. The paper calls such loops "a practical form of recursive self-improvement" |
| [Darwin Gödel Machine](https://arxiv.org/abs/2505.22954), May 2025 | A coding agent's code | In part: the agent makes each edit, and a fixed step tells it what to edit |
| [MetaRSI](https://arxiv.org/html/2609.06396), September 2026 | A system's training data, harness and weights, and the policy that chooses the next edit | In part: the agent that rewrites the policy "is not itself revised" |
| Example 85 | The instructions that write the changes | Yes |
| [Hyperagents](https://arxiv.org/abs/2603.19461), March 2026, revised November | An agent together with the agent that edits it | Yes |
| [SelfWrite](https://arxiv.org/abs/2611.29513), November 2026 | The model's own weights | Yes |

In all of them the tasks and the grading stay fixed.

Few studies have tested the second question. In several the later proposer did better; in others its advantage was not
consistent, or did not last. [Did the agent improve at improving?](self-improving-agents.md#editor-advantage) has the
results.

## What AI labs mean by it

In the reports of AI labs the name covers a larger loop: AI that helps to build the next AI.
[OpenAI](https://openai.com/index/research-acceleration-jagged-frontier/) defines it as "the process by which AI
accelerates the development of future AI systems", and
[Anthropic's chief executive](https://darioamodei.com/post/we-must-pace-the-frontier) writes that it "is starting to
happen across the industry, including at Anthropic".

*Full* recursive self-improvement is that loop without people in it, and neither lab says that it has reached it.
OpenAI wrote in
[December 2026](https://openai.com/index/preserving-human-understanding/): "We are not pursuing full recursive
self-improvement". Anthropic's [update of December 2026](https://www.anthropic.com/news/risk-report-updates) says "we
have not reached a stage where models successfully build their successors entirely from scratch".

## Boundaries

- A scripted model writes the same rewrites every time, so one run on three exam tasks is enough here. A live model
  writes different ones, and one good run can be luck. Run `optimize()` several times for each proposer, from the same
  start, and compare the exam scores and their spread, as in
  [Comparing two versions](phase5-evaluation.md#comparing-two-versions). More exam tasks and more trials measure one
  prompt better; only more runs compare the proposers.
- The exam decided which proposer is kept. For a final number, score that proposer's agent once on a fourth set of
  tasks, which decided nothing.
- Each generation costs one request for the new instructions, a whole run of `optimize()` and one run of the exam.
- Only the proposer kept last writes the next one. An archive, as in [Evolve programs](phase24-evolve-programs.md),
  would let an older one write too.

Read [proposer.py](../agent/ext/improve/proposer.py), [optimize.py](../agent/ext/improve/optimize.py) and
[85_improve_the_proposer.py](../examples/85_improve_the_proposer.py). The pages above were read on 2027-01-01.
