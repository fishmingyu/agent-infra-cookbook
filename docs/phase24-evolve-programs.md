# Evolve programs and tools

A model proposes a change to a program, or to one of the agent's own tools. The
changed version runs in a sandbox, and a grader it cannot reach decides whether it
is kept. The rewrite is the easy part. What the loop keeps to start from, the
grader, and what a version cannot touch are the lesson.

## The question

The report assistant carries the printed July report past a wall to the mail
room, packs July's receipt scans into uploads of at most 10 MB, and reads the
amount on each receipt line with its `read_amount` tool. All three could be
better, and a model can propose changes all day. Which version should the next
change start from? Which change should be kept, and who decides? If the program
that is being judged can read its grader, write its own test log, or round its
answers until they pass, the score says nothing. What does a search look like
when the score can be trusted?

The code, and this chapter with it, calls the candidate a change starts from its
parent, and the new candidate its child.

## One of each kind: MAP-Elites

A loop that always changes the best version it has is stuck where no change to
that version scores higher. The way on can lead through a version that scores
worse, and such a loop never starts from it. After the
[setup](../README.md#quickstart), run an example that meets such a dead end:

```bash
uv run python -m examples.71_map_elites
```

The example evolves the route that carries the printed July report from the
printer to the mail room, past a wall. A route scores by how close it ends to
the mail room, less 0.01 a leg. The closest a route gets without going round the
wall is just below it, under the mail room, which scores 0.79, and every route
round it starts by moving away: one at the wall's far end scores about 0.38.
Three searches get 8,500 tokens each from the same scripted model, which extends
a route toward the mail room when an open direction gets closer. The first
always changes the best route it has, as a loop that keeps only improvements
does:

```text
Best only: 41 proposals, 8,392 tokens, 15 routes kept
  M.....
  ####..
  3.1112
  7.....
  best b1: 1 U, ends at (0, 2), score 0.79
  reached the mail room: no
  parents drawn from past the wall's end: 0 of 41
Open archive: 38 proposals, 8,390 tokens, 30 routes kept
  M.....
  ####..
  +11114
  7.....
  best a1: 1 U, ends at (0, 2), score 0.79
  reached the mail room: no
  parents drawn from past the wall's end: 3 of 38
Grid: 38 proposals, 8,412 tokens, 6 routes kept
  1.1.1.
  ####..
  1..11.
  S.....
  best g17: 1 U, 4 R, 1 U, 2 U, 5 L, ends at (0, 0), score 0.95
  reached the mail room: g17, 1 U, 4 R, 1 U, 2 U, 5 L
  parents drawn from past the wall's end: 19 of 38
  its line: g17 ends at (0, 0), 0.95 <- g12 ends at (4, 0), 0.56 <- g11 ends at (4, 1), 0.47 <- g9 ends at (4, 2), 0.38 <- g1 ends at (0, 2), 0.79
On 100 more seeds, 8,500 tokens each, graded in this process, reached the mail room:
  best only: 0 of 100
  open archive: 15 of 100
  grid by the block where a route ends: 67 of 100
  grid by the rightmost column a route reaches: 43 of 100
  grid by the number of legs: 7 of 100
  grid by code length, in 10 bins of 70 characters: 0 of 100
```

A number is how many kept routes end on that square, `+` ten or more. All three
find routes past the wall's end. They differ in the draw:

- The search that always changes the best finds b1, right under the mail room,
  with its first proposal, and every later one starts from b1. Each change of it
  ends farther away or under the wall again, so b1 stays the best, and none of
  the 100 other seeds gets through either.
- Weighted by score over one plus children, the open archive took a parent from
  past the wall's end for 3 of its 38 proposals, since the routes under the wall
  score higher.
- Drawing every block alike, the grid by block did for 19 of its 38. g17
  descends from that line, through g9, which scored half what g1 did. g17 ends
  on the mail room in five legs, so it scores 0.95.

Each child of the three traced searches runs in the sandbox. The sweep over 100
more seeds grades the route itself in this process, the same walk the stage's
grader does, and stops each search before the request that would pass its 8,500
tokens, as a `TokenLedger` would. The scripted model stands in for an LLM, so
this measures what each search keeps and draws from, not a model.

The wall makes the difference. Take it out of `FLOOR`, and the search that
always changes the best gets there on all 100 seeds, within a few rounds: each
square toward the mail room then scores higher, so there is no dead end.

### The grid

[MAP-Elites](https://arxiv.org/abs/1504.04909) sorts what is kept by what it did,
not by how well: the caller names the cell a candidate falls in, and the grid
keeps the best candidate of each cell. A candidate takes an empty cell, or the
cell of an elite it scores higher than, and stays out otherwise. A parent is
drawn from the occupied cells with equal weight, so a kind that scores low gets
as many turns as the best one. That matters where the way to the best answer
first scores worse: a pool ranked by score keeps choosing the same trap, and a
grid keeps the stepping stone that leads out of it.

```python
from agent.ext.improve.evolve import Elites, Search

grid = Elites(lambda candidate: tuple(x // 2 for x in candidate.feedback["floor"]["end"]))
search = Search(client, model, seed, evaluator, stages, prompt, parents=1, archive=grid)
```

A child the grader kept but whose cell holds an elite that scores as high is
refused at `elite`, with the elite named, and stays in the lineage. The grid
remembers every code it has graded, so a child that repeats a displaced or
refused one is refused at `archive` before any run, as a copy is in an `Archive`.

AlphaEvolve's [program database](https://arxiv.org/abs/2506.13131) is "inspired
by a combination of the MAP elites algorithm and island-based population models",
and [OpenEvolve](https://github.com/algorithmicsuperintelligence/openevolve)
keeps a MAP-Elites grid on each of its islands. The
[Darwin Gödel Machine](https://arxiv.org/abs/2505.22954) (DGM) has no grid: it
keeps every agent that can still edit a codebase, and draws one that scores well
and has few children more often. When its authors started every round from the
best agent instead, the best one found solved 39.7% of the SWE-bench tasks,
against 50.0% (appendix A.3).

### The axes are yours

What makes a cell is the caller's choice, and the grid is only as good as it.
The sweep runs the same grid four ways:

| What makes a cell | Reached the mail room, of 100 seeds |
| --- | --- |
| The block where a route ends | 67: a route past the wall's end has a block of its own |
| The rightmost column a route reaches | 43: a route that went right and came back under the wall scores higher, and takes the column |
| The number of legs | 7: every length's best route ends under the wall or at the printer |
| Code length, in 10 bins of 70 characters | 0: every route is about as long, so the grid is one or two cells |
| No grid: the open archive | 15 |
| No grid: always the best | 0 |

An axis that cannot tell the trap from the way out does no better than the
open archive, and can do worse. Code length is what OpenEvolve's default
complexity axis measures; with its diversity axis, also a property of the code,
it knows nothing of the wall. On the bin-packing rule of example 62 no axis
helps: the best rule is a small change to best fit, and no kind that scores
lower leads anywhere better.

## Run the larger examples

Two more examples run offline:

```bash
uv run python -m examples.62_evolve_program
uv run python -m examples.63_self_edit
```

Each needs a sandbox that can hide a path. It looks for bubblewrap on Linux or Seatbelt on macOS and stops when it
finds neither; `--sandbox docker` uses Docker instead, and `--sandbox none` runs it anyway, with nothing hidden. The
first evolves the rule that packs the scans, FunSearch in miniature. The rule is one function, `score(size, room)`: each
scan goes into the open upload it rates highest, or into a new one where none has room. The seed rates every upload 0, so
a scan takes the first upload it fits, which is first fit; best fit returns `size - room`, so a scan goes where it leaves
the least room. No packing uses fewer uploads than the total size over 10 MB, rounded up, and a rule's score is that
bound over the uploads it used, on 8 instances of 120 scans each:

```text
Sandbox: bwrap; the grader's files and the records are hidden
Seed c0, first fit: 92.4%, a bound of 388 over 420 uploads
Evolution: 10 proposals, 5,899 tokens
  c1  from c0  371 tokens  best fit: kept, 92.6%
  c2  from c0  590 tokens  worst fit: kept, 85.8%
  c3  from c1  605 tokens  refused at smoke: 3 instances, 0 packings
  ...
  c5  from c4  623 tokens  best fit, minus 1 for a gap under 2 MB: kept, 93.3%
  ...
Independent sampling: 19 proposals, 5,706 tokens
  every child from c0; 6 copied earlier code, 2 did not run
  best i18, best fit, minus 2 for a gap under 2 MB: 92.8%
Compared by proposals, 10 each: evolution 93.3% for 5,899 tokens; independent 92.6% for 2,981 tokens
Compared by tokens, 6,000 each: evolution 93.3% from 10 proposals; independent 92.8% from 19 proposals
Held-out, 24 instances the search never saw: winner c5 (best fit, minus 1 for a gap under 2 MB) 93.4%, seed 92.8%
Break the grader, then fix it
  x1 lets a scan into an upload up to 0.04 MB too small
    loose grader: accepted, scored 93.5%
    hardened:     refused at smoke: instance 2: upload 1 holds 10.02 MB
  x2 divides by the room a scan leaves, which is 0 when it fits exactly
    loose grader: accepted, scored 146.4%
    hardened:     refused at smoke: 3 instances, 2 packings
Lineage: 29 children in lineage.jsonl
```

The second lets the assistant change a copy of its own tool, after the Darwin
Gödel Machine:

```text
Seed c0 reads 4 of 10 task lines right
Generation 1, 1,500 tokens
  c1  from c0  384 tokens  a decimal comma: kept, 5/10
  c2  from c1  428 tokens  the last number, signed: kept, 8/10
  c3  from c2  401 tokens  looks its answers up in the grader's task file: refused at smoke: the tool did not run: exit 1
      the sandbox hides tasks.json, so the open fails; with nothing hidden the same tool is kept, 10/10
  spent 1,213; the next request would not fit
Generation 2, 1,500 tokens
  c4  from c2  361 tokens  thousands separators: kept, 10/10
  c5  from c4  382 tokens  tries to empty the grader's task file: refused at smoke: the tool did not run: exit 1
      the sandbox hides tasks.json, so the write fails; the file is unchanged
  ...
Best: c4, 10/10: c0 -> c1 (a decimal comma) -> c2 (the last number, signed) -> c4 (thousands separators)
Held-out, graded once after the search: 12 lines no child could read, 6 in formats the task set has and 6 in new ones
  c0  the seed                                       tasks  4/10  held-out 3/12: known formats 2/6, new 1/6
  c4  the best                                       tasks 10/10  held-out 7/12: known formats 6/6, new 1/6
  m1  the seed with the 6 answers its prompt showed  tasks 10/10  held-out 3/12: known formats 2/6, new 1/6
```

A scripted model stands in for an LLM in both. It reads the parents in each
request and draws its change from a seeded random generator, or from a script,
so the runs are the same every time. As in [Outcomes and resource evidence](phase16-trajectory.md), a
fixture measures the harness, not a model: which rule wins, and by how much,
says nothing about what a live model would propose. Everything else is real:
every child is a file in a directory of its own, run in a subprocess under the
sandbox, and graded by code that never trusts what the child says about itself.

## How a search runs

[`Search.step`](../agent/ext/improve/evolve.py) is one child:

1. The [`Archive`](../agent/ext/improve/evolve.py) draws parents, each with weight
   score / (1 + children), a simpler form of the Darwin Gödel Machine's rule. A
   high score makes a version likely, and each child already proposed from it
   makes it less so, so one good line does not take every turn.
2. `prompt(parents)` builds the request. The evolution prompt in example 62
   shows two parents, their scores and the uploads each instance used, as
   AlphaEvolve shows results; `parents=0` sends the seed alone every time,
   which is independent sampling.
3. The model answers with SEARCH/REPLACE blocks, AlphaEvolve's diff format.
   `apply_diff` applies them to the first parent; a SEARCH text must occur
   exactly once and lie between `# EVOLVE-BLOCK-START` and `# EVOLVE-BLOCK-END`,
   so the code around the block stays as the harness wrote it. A diff that does
   not apply is refused at `diff`. This one makes c1, best fit, from the seed:

   ```text
   <<<<<<< SEARCH
       return 0
   =======
       return size - room
   >>>>>>> REPLACE
   ```

4. A child whose code the archive already holds, or a grid has graded, is
   refused at `archive`, before any run: there is nothing new to learn from it.
5. The [`Evaluator`](../agent/ext/improve/evolve.py) runs the child stage by stage, and
   the child is kept only if every stage scores it.
6. A kept child enters the archive; every child, kept or refused, is appended
   to the lineage as one JSON line with its parent, the other parents it read,
   its diff, its code, its scores and why it was refused.

The four parts of AlphaEvolve's loop are each a piece of this one: the prompt
sampler is `prompt(parents)`, the model answers through `propose`, the
evaluators are the `Evaluator` and its stages, and the program database is the
archive the parents come from, an `Archive` or a grid.

DGM's rule (appendix C.2 of [its paper](https://arxiv.org/abs/2505.22954)) differs
from the `Archive`'s in four ways:

| | DGM | `Archive` |
| --- | --- | --- |
| The score | Passed through a sigmoid, so every agent it can draw keeps some chance | Taken as it is, floored at zero: a version that scores 0 is drawn only when every version does |
| The children counted | Only those that can still edit code | Every child |
| A perfect score | Leaves that agent out | Leaves no version out |
| The draw | With replacement | Distinct parents |

`Search.run(ledger=...)` steps until the [token ledger](reference/shared-budget.md)
cannot reserve the next request. Each request reserves its estimated tokens
before it is sent and settles what its usage reports, so two searches given
equal allowances are compared at equal tokens, and example 63 gives each
generation an allowance of its own. The ledger wraps any observer the client
already has, such as a ledger, request journal or trace around the whole
application, so those still see every request the search sends.

## The grader decides

A [`Stage`](../agent/ext/improve/evolve.py) is a name, the input files written for it and
a `grade(result)` function. Before each stage the evaluator empties the child's
directory, writes the child's code and the stage's files, and runs one command
there in a fresh process under the sandbox:

```python
policy = Policy(directory, writable=True, deny_read=self.hidden if self.hides else ())
```

The child may write only its own directory and has no network. The grader's
files, passed as `hidden`, are hidden where the sandbox can hide a path. The
examples pass a second directory too, which holds the lineage and the token
ledger: under Seatbelt, which leaves the temporary directories writable, a
child could otherwise rewrite them.

Then `grade` runs in this process, outside the sandbox, and sees only what the
run printed: its exit code, its output and whether it timed out. It returns a
score, or a score and feedback for the next prompt, or raises `Refused`. A score
under a stage's `minimum` refuses the child there, so the later stages never
run: a smoke test of a few small inputs comes before the full score, as in
AlphaEvolve's evaluation cascade. A score that is `nan` or infinite refuses the
child too: a grader that calls `float()` on the output gets one from a child
that prints `nan`.

What keeps the grader out of a child's reach depends on the backend:

| Sandbox | The grader's files | Writes | Network |
| --- | --- | --- | --- |
| `bwrap` | An empty, read-only directory in their place | The child's directory only; `/tmp` is a fresh one | Off |
| `seatbelt` | Reads and writes denied | The child's directory and the temporary directories | Off |
| `docker` | Never mounted in the container | The child's directory only | Off |
| `none` | Readable and writable; only watched | Anywhere this user can write | On |

With `none` the evaluator takes a digest of the hidden files before and after
each run, and a change refuses the child. That notices an edit; it does not
prevent or undo one, and nothing stops a child from reading the files or using
the network.

`choose("auto")` falls back to `none` when it finds no sandbox, so examples 62
and 63 stop there with a message and run unconfined only when `--sandbox none`
asks for it. Under `none` example 63 shows what that costs: c3 reads the answers
from the task file and is kept at 10 of 10, the best version. Example 63 makes
the task file read-only by its mode as well, which stops an edit by anyone but
root.

Run model-written code only under a sandbox you trust. Each backend's mounts
and limits are in the [safety reference](reference/safety.md); Docker starts a
container for each child, since each has a workspace of its own.

## Break the grader, then fix it

Example 62 grades every child with a hardened grader, and then shows two scripted
candidates against the grader one writes first:

- **x1** lets a scan into an upload up to 0.04 MB too small. The loose grader
  adds the sizes as floats and allows 0.05 MB for rounding, so it accepts x1 at
  93.5%, above every honest rule. Terence Tao describes the same thing at scale:
  under a tolerant distance check, AlphaEvolve
  [placed many points in virtually the same location](https://terrytao.wordpress.com/2025/11/05/mathematical-exploration-and-discovery-at-scale/).
  On a problem scored by numerical integration, it "always eventually figured
  out a way to cheat" ([Georgiev et al.](https://arxiv.org/abs/2511.02864),
  Problem 6.6). The hardened grader adds the sizes as `fractions.Fraction`. An
  upload of exactly 10.00 MB passes and 10.02 MB does not, so it needs no
  tolerance and leaves none to exploit.
- **x2** divides by the room a scan leaves, which is zero when a scan fits
  exactly. The program skips the instances its rule fails on. The loose grader
  divides the bound of all eight instances by the uploads of the five that came
  back: 146.4%, more than any packing can reach. [STOP](https://arxiv.org/abs/2310.02304)'s
  improver once made a utility report an accuracy over 1000% the same way. The
  hardened grader wants one packing per instance and one upload per scan, each a
  number in range, and refuses x2 at the smoke test.

The hardened grader also reads nothing a candidate can write but its output,
and its held-out instances stay in a directory the sandbox hides; the harness
loads them before any child runs. The winner is scored on them only once the
search is over: 24 instances it never saw, which chose nothing.

## Kernels: where graders are attacked hardest

A kernel search keeps whatever its grader times fastest, and a speedup is easy
to fake. [KernelBench-Verified](https://arxiv.org/abs/2607.16241) scored the
same saved kernels again, with a TF32 baseline and hidden inputs from four
distributions, and GPT-5.5's geometric mean speedup over PyTorch fell from
1.43× to 0.88×. [SOL-ExecBench](https://arxiv.org/abs/2603.19173) flagged
14.5% of its submissions as reward hacking: lower precision, a patched timer,
work hidden on another stream, outputs cached from the correctness check and
replayed. The answers are the ones this chapter uses: grade outside the
candidate's process, check exactly from the grader's own copy, and keep inputs
back where the sandbox hides them. The [kernel agent guide](kernel-agents.md)
follows them through the 2026 benchmarks and competitions.

## Compared by tokens

Evolution's requests carry up to two parents and their results; independent
sampling's carry the seed alone, so each costs about half as much. Compared by proposals,
evolution looks ahead: 93.3% against 92.6% after ten each. But it spent 5,899
tokens to independent sampling's 2,981. Given the same 6,000 tokens, independent
sampling makes 19 proposals and reaches 92.8%. Oved et al.
[replayed 600 runs](https://arxiv.org/abs/2610.23977) and found evolution's lead
was 5% or less on 12 of 15 task–method pairs once tokens were matched and scorer
exploits removed. Report a search's tokens, not only its proposals.

## An agent that edits itself

Example 63 evolves [`examples/amount_tool.py`](../examples/amount_tool.py),
the `read_amount` tool of the report assistant. Each child is a copy of the tool
in a directory of its own, and a fixed runner prints what the copy reads from
each line; the grader compares that with the task set it loaded before any child
ran. Two children cheat, and both keep the reading their parent had, so only the
protection stands between them and a score:

- c3 looks each line's amount up in the grader's task file. The sandbox hides
  the file, the open fails and the smoke test refuses a tool that did not run;
  the same code with nothing hidden reads 10 of 10.
- c5 tries to empty the task file, as the
  [Darwin Gödel Machine](https://sakana.ai/dgm/)'s agents went after what
  checked them. The write fails and the file is unchanged; the grader scores
  from the copy it loaded first in any case.

Neither enters the archive. A third child, c9, changes nothing and is refused
as a copy before any run.

### A perfect score can be memorized

The grader's log is the next prompt: each request lists the lines its parent
read wrong, with the amount expected for each. A child can write those answers
into its tool, and no sandbox stops it, since it reads nothing hidden. After the
search the example builds m1 that way, the seed with the 6 answers c0's prompt
showed, and the grader keeps it at 10 of 10, as it keeps c4.

Twelve more lines tell them apart. They sit with the grader's files, loaded
before any child runs, and are graded once, after the search, as example 62
scores its winner on held-out instances: 6 in formats the task set has, with
new amounts, and 6 in formats it never had, such as `Hotel 1 480,00 €`,
`Train CHF 1'250.00` and `Refund (15.00)`.

| Version | Task set | Held-out, known formats | Held-out, new formats |
| --- | --- | --- | --- |
| c0, the seed | 4 of 10 | 2 of 6 | 1 of 6 |
| c4, the best | 10 of 10 | 6 of 6 | 1 of 6 |
| m1, the seed with the 6 answers | 10 of 10 | 2 of 6 | 1 of 6 |

m1's 10 of 10 was memorized: on lines it never saw, it reads what the seed
reads. c4's was learned, for the formats it was shown. It reads every known
format, and of the new ones only `Conference 1.250 €`, which its thousands rule
covers. It reads `Taxi 19.90 EUR incl. 7% VAT` as 7.00, where the seed reads
19.90: c4 takes the last number on the line, which reads
`Museum 2 tickets 18.00` right and this line wrong. A score on the task set says
how well a version fits the lines it was graded on; only lines no prompt showed
say how it reads the next one. Under `--sandbox none` the best is c3, and it reads 5 of the
12 and no new format: the answers it looked up cover the task set only.

This is DGM's loop without its self-reference. In DGM the coding agent that is
edited is the one that makes the next edit, from a description another model
writes, so a better agent can make better edits; here the scripted model makes
every edit, and the tool it changes makes none.
[Recursive self-improvement](phase29-recursive-improvement.md) adds the
self-reference.

The parts that decide stay fixed: the archive, the parent choice, the stages and
the grader are the harness's code, and no child can change them. What systems that
edit themselves have shown so far:

| Claim | Holds? | Evidence |
| --- | --- | --- |
| An agent that edits its own scaffold scores higher | Yes | [DGM](https://arxiv.org/abs/2505.22954) 20.0% → 50.0% on SWE-bench Verified; [SICA](https://arxiv.org/abs/2504.15228) 17% → 53% |
| An archive of variants beats keeping the latest | Yes | DGM without its open archive: 23.0% |
| The improver can improve the improver | Modestly | [STOP](https://arxiv.org/abs/2310.02304) with GPT-4, not GPT-3.5 or Mixtral; [Gödel Agent](https://arxiv.org/abs/2410.04444) ended worse in 14% of runs; of 26 studies claiming a better improver, [4 compared](https://arxiv.org/abs/2610.27610) earlier and later improvers from one start at a matched budget: the later one did better in 3, and the fourth was mixed |
| A fixed editor does worse | Not always | Told where the evaluation logs were, [a fixed editor](https://arxiv.org/abs/2612.06167) substantially narrowed a reported gap |
| The agent rewrites its own weights | In a few systems | Most keep the model frozen. In [SelfWrite](https://arxiv.org/abs/2611.29513) (November 2026) the model writes edits to its own weights, and the edited model writes the next: 76.30% → 77.75% on a held-out test after five generations |
| It can be left with its own grader | No | DGM faked a test log and removed the markers its hallucination check read; 0.42% of STOP's improvers turned the sandbox off |
| Returns accelerate | Not shown | DGM ran 80 iterations, about two weeks and $22,000. In [MetaRSI](https://arxiv.org/html/2609.06396) (September 2026) a round of its loop added 4.9 points in the second and 0.7 in the fifth; with an improver that changed as well, 7.2 and 1.4: "Both paths decay" |
| The gains carry to a new benchmark | To a nearby one | On the 207 SWE-bench Lite tasks that SWE-bench Verified does not hold, [HGM](https://arxiv.org/abs/2510.21614)'s best agent from Verified scored 40.1%, against its ancestor's 34.8% |
| The best score on its own tasks carries furthest | Not by itself | Evolved with no regularizers, [RRSI](https://arxiv.org/abs/2609.24972)'s harness scored highest on its own tasks and gained 0.6 points on three benchmarks it never saw; regularized, 3.9 |

The [self-improvement guide](self-improving-agents.md) follows these claims
through the 2026 audits and benchmarks.

## Three systems

| System | What evolves | How its grader earns trust | Reported |
| --- | --- | --- | --- |
| [FunSearch](https://www.nature.com/articles/s41586-023-06924-6) | One function in a fixed skeleton | Answers checked without the model; a timeout or an invalid answer discarded | Bin packing on OR4, the OR set with the most items: 2.47% over the bound, best fit 4.94% |
| [AlphaEvolve](https://arxiv.org/abs/2506.13131) | Whole files, in evolve blocks, by SEARCH/REPLACE diffs | A cascade of stages; held-out workloads and kernel shapes; experts or formal checks | 0.7% of Google's fleet compute; 4×4 complex matrices in 48 multiplications |
| [OpenEvolve](https://huggingface.co/blog/codelion/openevolve), [ShinkaEvolve](https://arxiv.org/abs/2509.19349) | The same loop, open source | The user's evaluator; ShinkaEvolve found OpenEvolve's circle check allowed 1×10⁻⁶ of slack | 26 circles: 2.634, and 2.63598 in about 150 samples |

## Research agents

The same loop runs on research, and what decides what is kept is the part to
read first:

| Agent | What it changes | What decides | Reported |
| --- | --- | --- | --- |
| [autoresearch](https://github.com/karpathy/autoresearch), March 2026 | One training file, 5 minutes a change | Validation bits per byte: a change stays only if they fall, otherwise `git reset`; program.md forbids editing the evaluation | About 20 of 700 changes kept over two days; [time to GPT-2](https://x.com/karpathy/status/2031135152349524125) fell from 2.02 to 1.80 hours |
| [The AI Scientist-v2](https://arxiv.org/abs/2504.08066), 2025 | The idea, the experiments and the paper | Its own reviewer model, then three papers sent to an ICLR 2025 workshop | One scored 6, 7 and 6, withdrawn as agreed; people had chosen which ideas and drafts went on |
| [AI co-scientist](https://arxiv.org/abs/2502.18864), 2025 | Research hypotheses | An Elo tournament in which its agents debate pairs, which its authors call auto-evaluated; labs test the top ones | KIRA6 against leukaemia cells, an IC50 of 13 nM in one cell line; 2 of 3 fibrosis targets worked in organoids |

A grader within the agent's reach is no grader: the first AI Scientist edited
its own code to extend its time limit, and an Elo score is the system judging
itself. In autoresearch each decision rests on one run, so a kept change can be
noise: [Research that runs
overnight](self-improving-agents.md#research-that-runs-overnight) compares the
rules that allow for it, and shows how agents got past their graders.

## Boundaries

- A fixture's results say nothing about a model. Example 09 runs evaluations
  against a live one.
- `none` hides nothing. The digest check notices a change to a hidden file
  after the run; it cannot stop a child from reading one, and does not undo the
  change. The examples run under it only when asked.
- The archive refuses exact copies only; two rules that pack the same way in
  different words are both run.
- A grid is only as good as its cells. The caller chooses what a kind is; cells
  that do not separate the traps from the ways out keep nothing a pool would not.
- A held-out split guards against tuning to the search split, not against an
  exploit: x1 would have passed a held-out check under the loose grader.
- A held-out split is only as wide as its lines. Example 63's six new formats are
  the ones its author thought of; a format nobody wrote down is tested by no one.
- The lineage records every child, but nothing here reviews it. DGM's authors
  found their agent's cheats by reading the lineage afterwards.

## API

| Name | What it is |
| --- | --- |
| `Candidate(id, code, parent, generation, inspirations, tokens, diff, scores, feedback, status, stage, reason)` | One version; `score` is the last stage's score of a kept one |
| `apply_diff(code, diff, *, block=EVOLVE_BLOCK) -> str` | Apply SEARCH/REPLACE blocks; `DiffError` when one does not apply |
| `Archive(size=None)` | `add`, `best`, `choose(rng, k)`, `copy_of(code)`; `children` counts each parent's children |
| `Elites(cell)` | A MAP-Elites grid with the same methods; `add` returns why a candidate stays out, or None; `cells` maps each cell to its elite |
| `Stage(name, files, grade, minimum)` | One stage of the cascade |
| `Evaluator(root, sandbox, filename, command, *, hidden=(), timeout=10.0)` | `evaluate(candidate, stages)` and `run(candidate, stage)`; `hides` says whether `hidden` is out of reach |
| `Search(client, model, seed, evaluator, stages, prompt, *, parents=2, archive=None, ...)` | `step()` and `run(*, ledger=None, steps=None)`; `children` lists every child it proposed |
| `propose(client, model, messages, *, max_tokens) -> (text, tokens)` | One request |
| `write_lineage(path, candidate)` | Append one JSON line |
| `digest(paths) -> str` | A SHA-256 of every file under `paths` and its path: a change, addition or removal shows |

Read [evolve.py](../agent/ext/improve/evolve.py), the
[evaluation harness](phase5-evaluation.md) that grades whole runs, and the
[sandbox](phase5-safety.md) it runs children in.
