# Prompts and skills from experience

Improve an agent from its own runs: a model writes a change, a better system prompt or a new skill, and a fixed
evaluation keeps it only when it helps and does not hurt.

## The question

In [Evaluation](phase5-evaluation.md) the `multiply` task never passed: the model added where it should have
multiplied. It will go on failing until something about the agent changes. A model can read those failed trials and
write a line for the system prompt. It can also write a skill from a report the agent got right. Either change is easy
to make. What decides whether to keep it, and what stops a change that only fits the tasks it came from?

## One loop

The agent only does its tasks. The loop around it does the improving, and has four parts:

| Part | What it is | In `optimize` |
| --- | --- | --- |
| Candidate | The version being tried, here a whole system prompt | `Candidate` |
| Proposer | A model request that reads what went wrong and writes the next candidate | `_propose` |
| Grader | Tasks with a check, which neither a candidate nor the proposer can change | `run_eval`, on the application's tasks |
| Archive | The versions kept; beside them, a log of every candidate tried and its score | `current`, the one kept last; the log is the lineage file |

```python
kept, log = [first], []
while budget_left():
    parent = choose(kept)           # the version to start from
    child = propose(parent, log)    # a model writes the next version
    score = grade(child)            # scored on tasks, each with a check
    if good_enough(score, parent):  # is its score higher than its parent's?
        kept.append(child)
    log.append((child, score))      # kept or refused, it is logged
return best(kept)
```

That decides what to keep. It does not stop a change that only fits its tasks: the proposer reads the tasks that failed
with the answers their checks want, and it can write one of those answers into the prompt. So the tasks are two sets.
The proposer reads the failed **practice tasks**, which the code calls the search split, and never a **held-out task**.
A candidate is kept only if its practice score rises and its held-out score does not fall. Held-out tasks decide every
round, so they are a validation set, and a final result belongs on a third set that decided nothing.

Every candidate is written down, kept or refused, so a change can be read and undone.

## Run it offline

After the [setup](../README.md#quickstart):

```bash
uv run python -m examples.60_optimize_prompt --no-held-out
uv run python -m examples.60_optimize_prompt
uv run python -m examples.61_skills_from_experience
```

The first two rewrite a system prompt in two rounds. With `--no-held-out` the practice tasks decide alone:

```text
search:   add-nested, multiply, multiply-tight
held-out: none
candidate 0: Use the arithmetic tools. Return only the final integer.
  search    0.33  passed: add-nested
  kept: the starting prompt
candidate 1: Use the multiply tool for products.
  search    0.67  passed: add-nested, multiply
  kept: search 0.33 → 0.67 rose; no held-out split
candidate 2: If asked for a product, answer 45.
  search    1.00  passed: add-nested, multiply, multiply-tight
  kept: search 0.67 → 1.00 rose; no held-out split
lineage: 3 lines, 3 kept
prompt now: candidate 2
  Use the arithmetic tools. Return only the final integer.
  Use the multiply tool for products.
  If asked for a product, answer 45.
asked for (1 + 2) * (3 + 4), which is 21, it answers 45
```

`multiply-tight` allows two requests, too few to call the tools and answer. Its check wants 45, and the proposer reads
the checks of the tasks that failed, so its second proposal writes that answer into the prompt. Every practice task
passes, and every other product is now answered 45 too. The second command holds two tasks out:

```text
search:   add-nested, multiply, multiply-tight
held-out: add-pairs, multiply-pairs
candidate 0: Use the arithmetic tools. Return only the final integer.
  search    0.33  passed: add-nested
  held-out  0.50  passed: add-pairs
  kept: the starting prompt
candidate 1: Use the multiply tool for products.
  search    0.67  passed: add-nested, multiply
  held-out  1.00  passed: add-pairs, multiply-pairs
  kept: search 0.33 → 0.67 rose; held-out 0.50 → 1.00 did not fall
candidate 2: If asked for a product, answer 45.
  search    1.00  passed: add-nested, multiply, multiply-tight
  held-out  0.50  passed: add-pairs
  refused: search 0.67 → 1.00 rose; held-out 1.00 → 0.50 fell
lineage: 3 lines, 2 kept
prompt now: candidate 1
  Use the arithmetic tools. Return only the final integer.
  Use the multiply tool for products.
asked for (1 + 2) * (3 + 4), which is 21, it answers 21
```

`multiply-pairs` wants 21 and candidate 2 answers 45, so the held-out score falls and candidate 2 is refused.
`optimize` puts the agent's own prompt back when it returns; the example then sets the candidate it returned, prints
that prompt and asks the agent for the product.

Example 61 drafts skills from three July report trials and admits one:

```text
july-report: passed: answer 'Saved.'; the report is in the folder
  drafted monthly-report
admit monthly-report?
  august-report: failed without it, passed with it
  august-meals: passed without it, passed with it
  approval asked: admit_skill monthly-report: approved
  admitted: no held-out task did worse, and it was approved
june-report: failed: answer 'Saved.'; no reports/june.md
  not drafted
july-meals: passed: answer 'Saved.'; the report is in the folder
  drafted meals-total
admit meals-total?
  august-report: passed without it, passed with it
  august-meals: passed without it, failed with it
  refused: held-out tasks did worse with it: august-meals
staging: meals-total
catalog reads: monthly-report
```

In both examples, a scripted model stands in for the agent's model, for the proposer and for the drafter. It follows a
line of the prompt only when the system prompt holds it, and a skill only when it reads one. The runs check the loop,
the gate, the replays and the lineage; as in [Outcomes and resource evidence](phase16-trajectory.md), a fixture
measures the harness, not a model. Run [example 09](../examples/09_eval.py) without `--offline` to score a live model.

## How it works

### Two sets of tasks, one rule

[`optimize(agent, search, held_out, lineage=...)`](../agent/ext/improve/optimize.py) scores the agent's prompt on both
sets with `run_eval`, then rounds of:

1. **Propose.** One request goes through `client`, the agent's own by default. It carries the current prompt, the
   prompts tried and not kept, and each failed trial of a practice task: its messages, its answer, the checks it failed
   and the task's checks. It never carries a held-out task. The reply's text is the next candidate.
2. **Grade.** The candidate runs on both sets, with the same fixture, `prepare`, `observe` and `grade` as the first
   score. In either score, a task whose every trial was an error, such as a lost connection, runs once more.
3. **Keep or refuse.** `_gate` keeps it only if every task of both sets could be scored, with it and with the current
   prompt, its practice pass rate rises and its held-out pass rate does not fall. A task that still has no pass rate
   would drop out of its set's mean, which could hide a fall or look like a rise, so the candidate is refused.
4. **Log.** The candidate is appended to the lineage, kept or refused, before the next round starts.

The loop stops after `rounds` proposals, or when the kept prompt fails no practice task. It returns the best
candidate kept and puts the agent's own prompt back: whether to use the new one is the caller's choice. A proposal
that is blank, unchanged or tried before is logged as not kept without being scored, and a reply with no text at all
stops the loop with an `AgentError`. A task id in both sets raises `ValueError` before anything runs, since the
proposer would read that task's checks.

Pass rates are pass@1 averaged over a set's tasks, as `EvalReport.pass_at(1)` gives them, so a budget that runs
out counts as a failure and an API error is left out, as [Evaluation](phase5-evaluation.md#outcomes) scores them.

### The lineage

Each line of the lineage, the loop's log, is one `Candidate`: its `id`, the `parent` it was written from, the whole
`prompt`, the two rates, each task's pass@1 in `scores`, `accepted` and the `reason`. A second run appends to the same
file and numbers after its highest id. `read_lineage(path)` reads it back. To undo a change, set `agent.system_prompt`
to an earlier line's prompt; to see why one was refused, read its reason.

### Write a skill only from a run that worked

The same loop can add a skill. The candidate is then a new `SKILL.md`, beside the skills the agent has, and the
proposer writes it from a run that passed. The code calls it a draft until it is kept.

[`draft_skill(trial, staging, grade=..., model=..., client=...)`](../agent/ext/improve/experience.py) sends the proposer
a trial only if it passes three tests:

- it passed: `trial.outcome == "passed"`;
- its environment was observed: `trial.environment` set by run_eval's `observe`;
- `grade`, the application's grader of that environment, passes it again: `grade(trial)` is empty.

The grader is asked again because a trial records no sign that one ran: with `observe` and no `grade`, a pass is
still the answer check. Any other trial returns `None` and sends nothing. The June trial of the example answered
"Saved." to a folder that refused the write. Its answer check passed and its grader, which reads the folder, failed
it, so the proposer never sees it.

The proposer gets the trial's task, answer, environment and messages, and replies with a `SKILL.md`. Its text is
model output, so it is checked before anything trusts it: a valid name, at most 100,000 bytes, a name not already
staged, and frontmatter that `Skill.load` accepts. A draft that fails any check leaves nothing behind. A draft is
written to `staging/<name>/SKILL.md`, a folder no agent reads.

### Keep it if it does no harm and a person approves

A new prompt is kept only if its score rises. A new skill can be good and leave every score as it was, when no
held-out task calls for it. So the held-out tasks only have to show that it does no harm, and whether it is worth
having is a person's decision. [`admit(skill, root, build, held_out, approve=...)`](../agent/ext/improve/experience.py)
decides one draft:

1. `build(skills)` is the application's agent with those skills in its `Catalog`. The held-out tasks run with the
   skills already in `root`, then with them and the draft, through `run_eval` and the same graders.
2. If any task's pass@1 falls with the draft, or either run leaves a task without a score, the draft is refused, and
   nobody is asked. An empty held-out split raises `ValueError`: it would check nothing.
3. Otherwise `approve` receives a call to `admit_skill` whose arguments are the skill's name, its whole `SKILL.md`
   and each held-out task's two scores, so the person reads the instructions they admit. The call runs through a
   `ToolRegistry` with `needs_approval=True`, so the rule is the one a run has for any tool: `True` approves, a
   string refuses with that reason, and without `approve` it is refused. The callback is the application's own: it
   shows the call to a person and returns their answer. The call is not part of a run, so an approver that looks
   the call up in a run, such as `DurableSession.approve`, cannot answer it.
4. Approved, the directory moves from staging into `root`, unless a skill of that name was admitted meanwhile,
   which refuses it.

`installed(root)` loads every skill in `root`; pass them to `Catalog(tools, installed(root))`. A refused draft stays
in staging for a person to read or delete. The Catalog's contract is unchanged: it reads trusted skill metadata,
and a skill becomes trusted only through this gate.

In the example, `monthly-report` makes the August report pass, since it says to total each category, and changes
nothing for the meals total. `meals-total` copied the July run as it was done, month and file included; with it
the August meals total is saved to `reports/july-meals.md`, so it is refused.

## Connect it

```python
from agent.ext.evaluation.evals import load_tasks
from agent.ext.improve.optimize import optimize, read_lineage

best = optimize(agent, load_tasks("evals/products-search.json"), load_tasks("evals/products-held-out.json"),
                lineage="lineage.jsonl", rounds=3)
agent.system_prompt = best.prompt  # or any earlier line of read_lineage("lineage.jsonl")
```

```python
from agent.ext.evaluation.evals import run_eval
from agent.ext.improve.experience import admit, draft_skill, installed
from agent.ext.scale.skills import Catalog

report = run_eval(build(installed("skills")), tasks, prepare=reset, observe=read_folder, grade=check_folder)
for trial in (trial for summary in report.tasks for trial in summary.trials):
    if (skill := draft_skill(trial, "staging", grade=check_folder, model=agent.model, client=agent.client)):
        admit(skill, "skills", build, held_out, approve=ask_a_person, prepare=reset, observe=read_folder,
              grade=check_folder)
catalog = Catalog(tools, installed("skills"))
```

| Call | Contract |
| --- | --- |
| `optimize(agent, search, held_out, *, lineage, rounds=3, trials=1, fixture=None, client=None, prepare=None, observe=None, grade=None, instructions=REFLECT)` | Returns the best kept `Candidate`. `instructions` is the system prompt of the proposer's request. `rounds` below 1, no practice task or a task in both sets raise `ValueError`; with no held-out task the practice tasks decide alone. The lineage file is opened before any request, so a bad path fails first. |
| `Candidate(id, parent, prompt, search, held_out, accepted, reason, scores)` | One line of the lineage; `search` and `held_out` are None when nothing could be scored. |
| `read_lineage(path)` | Every candidate in the file, in order; none for a missing file. |
| `draft_skill(trial, staging, *, grade, model, client)` | The staged `Skill`, or `None` for a trial that did not pass, was not observed or fails `grade`. An invalid, oversized or duplicate draft raises `ValueError`. |
| `admit(skill, root, build, held_out, *, approve, trials=1, fixture=None, prepare=None, observe=None, grade=None)` | An `Admission(name, admitted, reason, before, after)`; `before` and `after` map each held-out task to its pass@1. A name already in `root` is refused; an empty `held_out` raises `ValueError`. |
| `installed(root)` | The skills in `root`, by name; none for a missing folder. |

## How others do it

| | What changes | What decides | What is kept |
| --- | --- | --- | --- |
| This runtime | The system prompt; a skill | Practice tasks rise and held-out tasks do not fall; for a skill, no held-out task does worse, then a person | Every candidate prompt in the lineage; a refused skill in staging |
| [Claude Code's skill-creator](https://github.com/anthropics/skills/blob/b0cbd3df1533b396d281a6886d5132f623393a9c/skills/skill-creator/SKILL.md) | A skill's description | A 60/40 split of trigger queries, each run 3 times, for at most 5 rounds; each skill run beside a baseline without it | `best_description`, "selected by test score rather than train score to avoid overfitting" |
| [OpenAI's self-evolving agents cookbook](https://developers.openai.com/cookbook/examples/partners/self_evolving_agents/autonomous_agent_retraining) | The agent's prompt | Four graders: 75% of them pass, or a mean score of 0.85; at most 3 tries in its code | Each version, with `VersionedPrompt.revert_to_version` |
| [GEPA](https://arxiv.org/abs/2507.19457) | Any text in a program, such as a prompt | A rewrite enters the pool only if its minibatch score improves, then is scored on a separate Pareto set, a validation set that picks the parents and the candidate returned | A pool of candidates, from whose Pareto front it combines lessons |
| [MIPROv2](https://dspy.ai/current/api/optimizers/MIPROv2/) | Instructions and few-shot examples | Bayesian search over minibatches, with the best checked on the full validation set | The best combination found |

The cookbook warns that its loop "risked overfitting to immediate grader feedback instead of achieving broader
generalization", and its GEPA section generalized better. Claude Code's skills guide checks a skill by "a baseline
comparison": each prompt "in a fresh session with the skill available and again with it turned off". Its `/verify`
skill records the steps that worked into its own `SKILL.md` and edits that file "only when it steered a run wrong".
Codex memories, off by default, come from past chats in the background, and `memories.disable_on_external_context`
keeps chats that used MCP, web search or tool search out of them.

Two results set the bar for skills a model writes itself. In
[SkillsBench](https://arxiv.org/abs/2602.12670v4) (v4, June 2026), curated skills raised the average pass rate from
33.9% to 50.5%, 16.6 percentage points. Skills that the models wrote for themselves, before they did the task, had
the opposite effect: each of the three configurations tried fell below its pass rate with no skills, by 8.1 to 11.5
points. [Voyager](https://arxiv.org/abs/2305.16291) adds a program to its skill library only once self-verification, a
second request to a model, says the task is done; removing it cost Voyager 73% of the items it discovered. Here a
skill is written after a run, and the application's grader, which reads what the run left in the folder, says that it
is done.

All pages were read on 2026-11-26. The numbers are their authors'; none of them is attributed to this cookbook.

## Boundaries

- A fixture measures the harness. The scripted model follows a line exactly when the prompt holds it, which no live
  model does; a live run needs more tasks and more trials than these.
- Held-out tasks decide every round, so the candidates slowly fit them too: report the final prompt on a third set of
  tasks that never decided anything.
- The proposer reads the checks of the practice tasks that failed. That is the feedback it needs, and also how
  candidate 2 learned the answer 45; keep the held-out tasks' checks out of its reach.
- One proposal per round, scored sequentially; no Pareto front, no population and no concurrency.
- A skill's text is instructions the model will follow. Its held-out runs show that it does no harm on those tasks,
  and say nothing of any other; that is why a person approves it.
- `admit` moves the directory once approved; nothing watches `root`, and a running Catalog keeps the skills it was
  built with.
- Neither function edits code, tools or the evaluation itself. The proposer's own instructions stay as they are too;
  [Recursive self-improvement](phase29-recursive-improvement.md) lets them change.

Read [optimize.py](../agent/ext/improve/optimize.py), [experience.py](../agent/ext/improve/experience.py) and the
examples [60_optimize_prompt.py](../examples/60_optimize_prompt.py) and
[61_skills_from_experience.py](../examples/61_skills_from_experience.py).
