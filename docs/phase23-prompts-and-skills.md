# Prompts and skills from experience

Let the agent propose a better system prompt and new skills from its own runs, and keep a change only when a fixed
evaluation says it helps and does not hurt.

## The question

In [Evaluation](phase5-evaluation.md) the `multiply` task failed every trial: the model added where it should have
multiplied. A model can read those failed trials and propose a line for the system prompt. It can also write a
skill from a report it got right. Either change is easy to make. What decides whether to keep it, and what stops a
change that only fits the tasks it came from?

Two rules answer both. The evaluation is fixed and stays out of the agent's reach: the tasks, their checks and the
graders are the application's, and the model only proposes. A change is kept only if it helps on the tasks it was
tuned on and does not hurt tasks the model never saw, a held-out split. That split decides every round, so it is a
validation set: a final result belongs on a third set that decided nothing. A third rule makes a change safe to
try: every candidate is written down, so it can be read and undone.

## Run it offline

After the [setup](../README.md#quickstart):

```bash
uv run python -m examples.60_optimize_prompt
uv run python -m examples.61_skills_from_experience
```

The first rewrites a system prompt in two rounds:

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
  rejected: search 0.67 → 1.00 rose; held-out 1.00 → 0.50 fell
lineage: 3 lines, 2 kept
prompt now: candidate 1
  Use the arithmetic tools. Return only the final integer.
  Use the multiply tool for products.
asked for (1 + 2) * (3 + 4), which is 21, it answers 21
```

`multiply-tight` allows two requests, too few to call the tools and answer. Its check expects 45, and the
reflection reads the checks of the tasks it failed, so the second proposal writes that answer into the prompt. It
passes every search task and fails `multiply-pairs`, which wants 21: the held-out split is what shows that the
rewrite memorized an answer. With `--no-held-out` the search split decides alone: candidate 2 is kept with every
task passed, and the last line says that the agent answers 45 where 21 is right. `optimize` puts the agent's own
prompt back when it returns; the example then sets the candidate it returned, prints that prompt and asks the agent
for the product.

The second drafts skills from three July report trials and admits one:

```text
july-report: passed: answer 'Saved.'; the report is in the folder
  drafted monthly-report
june-report: failed: answer 'Saved.'; no reports/june.md
  not drafted
july-meals: passed: answer 'Saved.'; the report is in the folder
  drafted meals-total
admit monthly-report?
  august-report: failed without it, passed with it
  august-meals: passed without it, passed with it
  approval asked: admit_skill monthly-report: approved
  admitted: no held-out task did worse, and it was approved
admit meals-total?
  august-report: passed without it, passed with it
  august-meals: passed without it, failed with it
  refused: held-out tasks did worse with it: august-meals
staging: meals-total
catalog reads: monthly-report
```

In both, a scripted model stands in for the agent's model, for the reflection and for the drafter. It follows a
rule only when the system prompt holds it, and a skill only when it reads one. The runs check the loop, the gate,
the replays and the lineage; as in [Outcomes and resource evidence](phase16-trajectory.md), a fixture measures the
harness, not a model. Run [example 09](../examples/09_eval.py) without `--offline` to score a live model.

## How it works

### Two splits, one rule

[`optimize(agent, search, held_out, lineage=...)`](../agent/ext/improve/optimize.py) scores the agent's prompt on both
splits with `run_eval`, then rounds of:

1. **Reflect.** One request goes through `client`, the agent's own by default. It carries the current prompt, the
   prompts tried and not kept, and each failed search trial: its messages, its answer, the checks it failed and the
   task's checks. It never carries a held-out task. The reply's text is the proposed prompt.
2. **Score.** The proposal runs on both splits, with the same fixture, `prepare`, `observe` and `grade` as the
   first score.
3. **Gate.** It is kept only if every task of both splits could be scored, its search pass rate rises and its
   held-out pass rate does not fall. A task whose every trial was an API error has no pass rate and would drop
   out of its split's mean, which could hide a fall, so it rejects the candidate.
4. **Write.** The candidate is appended to the lineage, kept or not, before the next round starts.

The loop stops after `rounds` proposals, or when the kept prompt fails no search task. It returns the best
candidate kept and puts the agent's own prompt back: whether to use the new one is the caller's choice. A proposal
that is blank, unchanged or tried before is written as rejected without being scored, and a reply with no text at all
stops the loop with an `AgentError`. A task id in both splits raises `ValueError` before anything runs, since the
reflection would read that task's checks.

Pass rates are pass@1 averaged over a split's tasks, as `EvalReport.pass_at(1)` gives them, so a budget that runs
out counts as a failure and an API error is left out, as [Evaluation](phase5-evaluation.md#outcomes) scores them.

### The lineage

Each line of the lineage is one `Candidate`: its `id`, the `parent` it was rewritten from, the whole `prompt`, the
two rates, each task's pass@1 in `scores`, `accepted` and the `reason`. A second run appends to the same file and
numbers after its highest id. `read_lineage(path)` reads it back. To undo a change, set `agent.system_prompt` to an
earlier line's prompt; to see why one was rejected, read its reason.

### Draft only from what the world confirms

[`draft_skill(trial, staging, grade=..., model=..., client=...)`](../agent/ext/improve/experience.py) drafts only from
a trial that passes three tests:

- it passed: `trial.outcome == "passed"`;
- its environment was observed: `trial.environment` set by run_eval's `observe`;
- `grade`, the application's grader of that environment, passes it again: `grade(trial)` is empty.

The grader is asked again because a trial records no sign that one ran: with `observe` and no `grade`, a pass is
still the answer check. Any other trial returns `None` and sends nothing. The June trial of the example answered
"Saved." to a folder that refused the write. Its answer check passed and its grader, which reads the folder, failed
it, so it is never shown to the drafter.

The drafter gets the trial's task, answer, environment and messages, and replies with a `SKILL.md`. Its text is
model output, so it is checked before anything trusts it: a valid name, at most 100,000 bytes, a name not already
staged, and frontmatter that `Skill.load` accepts. A draft that fails any check leaves nothing behind. A draft is
written to `staging/<name>/SKILL.md`, a folder no `Catalog` reads.

### Admit after replays and approval

[`admit(skill, root, build, held_out, approve=...)`](../agent/ext/improve/experience.py) decides one draft:

1. `build(skills)` is the application's agent with those skills in its `Catalog`. The held-out tasks run with the
   skills already in `root`, then with them and the draft, through `run_eval` and the same graders.
2. If any task's pass@1 falls with the draft, or cannot be scored with it, the draft is refused, and nobody is
   asked. An empty held-out split raises `ValueError`: it would check nothing.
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
| `optimize(agent, search, held_out, *, lineage, rounds=3, trials=1, fixture=None, client=None, prepare=None, observe=None, grade=None, instructions=REFLECT)` | Returns the best kept `Candidate`. `instructions` is the system prompt of the request that writes a rewrite. `rounds` below 1, an empty search split or a task in both splits raise `ValueError`; an empty held-out split lets the search split decide alone. The lineage file is opened before any request, so a bad path fails first. |
| `Candidate(id, parent, prompt, search, held_out, accepted, reason, scores)` | One line of the lineage; `search` and `held_out` are None when nothing could be scored. |
| `read_lineage(path)` | Every candidate in the file, in order; none for a missing file. |
| `draft_skill(trial, staging, *, grade, model, client)` | The staged `Skill`, or `None` for a trial that did not pass, was not observed or fails `grade`. An invalid, oversized or duplicate draft raises `ValueError`. |
| `admit(skill, root, build, held_out, *, approve, trials=1, fixture=None, prepare=None, observe=None, grade=None)` | An `Admission(name, admitted, reason, before, after)`; `before` and `after` map each held-out task to its pass@1. A name already in `root` is refused; an empty `held_out` raises `ValueError`. |
| `installed(root)` | The skills in `root`, by name; none for a missing folder. |

## How others do it

| | What changes | What decides | What is kept |
| --- | --- | --- | --- |
| This runtime | The system prompt; a skill | The search split rises and the held-out split does not fall; for a skill, no held-out task does worse, then a person | Every candidate prompt in the lineage; a refused skill in staging |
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
33.9% to 50.5%, 16.6 percentage points. Skills the models generated for themselves did the opposite: each of the
three configurations tried fell below its pass rate with no skills, by 8.1 to 11.5 points.
[Voyager](https://arxiv.org/abs/2305.16291) adds a program to its skill library only once self-verification says
the task is done; removing self-verification cost it 73% of the items it discovered. Here the check is the
application's grader on the world, not the model's own judgment.

All pages were read on 2026-11-26. The numbers are their authors'; none of them is attributed to this cookbook.

## Boundaries

- A fixture measures the harness. The scripted model follows a rule exactly when the prompt holds it, which no live
  model does; a live run needs more tasks and more trials than these.
- The held-out split decides every round, so it is a validation set and is tuned on a little each time: report the
  final prompt on a third set of tasks that never decided anything.
- The reflection reads the checks of the tasks it failed. That is the feedback it needs, and also how candidate 2
  learned the answer 45; keep the held-out split's checks out of its reach.
- One proposal per round, scored sequentially; no Pareto front, no population and no concurrency.
- A skill's text is instructions the model will follow. Replays show it does no harm on the held-out tasks, not that
  it is safe on every task; that is why a person approves it.
- `admit` moves the directory once approved; nothing watches `root`, and a running Catalog keeps the skills it was
  built with.
- Neither function edits code, tools or the evaluation itself. The instructions that write the rewrites stay as they
  are too; [Recursive self-improvement](phase29-recursive-improvement.md) lets them change.

Read [optimize.py](../agent/ext/improve/optimize.py), [experience.py](../agent/ext/improve/experience.py) and the
examples [60_optimize_prompt.py](../examples/60_optimize_prompt.py) and
[61_skills_from_experience.py](../examples/61_skills_from_experience.py).
