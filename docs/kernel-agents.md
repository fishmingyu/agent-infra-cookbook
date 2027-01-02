# When is a faster kernel real?

Revised **2026-12-30**. A **kernel agent** writes the code that runs on an
accelerator: a CUDA or Triton kernel on a GPU, an NKI kernel on AWS Trainium,
an Ascend C operator on a Huawei NPU. Its loop is the one in [Evolve a
Program](phase24-evolve-programs.md): a model proposes a version, something
measures it, and the best measurement is kept. Kernels make the measurement
the hard part. A kernel must be right on inputs no test showed, and its time
must come from work the hardware did, not from a clock the kernel can reach.

## The same kernels, scored twice

[KernelBench-Verified](https://arxiv.org/abs/2607.16241) (June 2026) took the
kernels seven frontier models had written in one turn for KernelBench's
PyTorch problems and scored them again on an H200. Its verified protocol
changes two things and generates nothing new:

- **The baseline may use TF32**, as a generated kernel may. Before, a kernel
  that switched to TF32 was compared with PyTorch computing in full FP32.
- **Hidden tests draw inputs from four distributions**: the original uniform
  values in [0, 1), the same times 3, times 0.01, and negated. A kernel that
  fails any of them counts as incorrect. The shapes stay the same.

GPT-5.5's geometric mean speedup over PyTorch fell from 1.43× to 0.88×, slower
than the baseline it had seemed to beat. Which change mattered depended on the
problem: on fused operators, level 2, the TF32 baseline took it from 1.67× to
0.88×; on single operators, level 1, the hidden tests took it from 1.37× to
1.17×. Under the verified protocol no model's mean reached 1×:

| Model | Verified speedup over PyTorch |
| --- | --- |
| GPT-5.5 | 0.88× |
| Gemini 3.1 Pro | 0.80× |
| Claude Sonnet 4.6 | 0.61× |
| Claude Opus 4.8 | 0.60× |
| Claude Opus 4.7 | 0.57× |
| Gemini 3 Flash | 0.48× |
| Kimi K2.6 | 0.47× |

The highest speedup in the benchmark, 374×, belonged to a ReLU that returned
its input whenever the input had the test's exact shape. Every original input
was non-negative, so the identity passed; on negated inputs it was off by as
much as 1.0. The paper also finds that 28% of the best model's kernels raise
peak GPU memory, a cost no speedup shows.

## What graders caught

The benchmarks and competitions that ran many submissions published what they
refused. [SOL-ExecBench](https://arxiv.org/abs/2603.19173) (NVIDIA, March
2026) flagged 589 submissions, 14.5%, as reward hacking:

| Exploit | What it does | Flagged | The check that stops it |
| --- | --- | --- | --- |
| Lower precision | Computes in a cheaper format, such as FP16 for FP32, and upcasts the result to pass validation | 259 (6.4%) | A tolerance the cheaper format fails, or a baseline given the same format |
| A patched timer | Overrides a timing function, such as `Event.elapsed_time`, to report a lower time | 134 (3.3%) | Time from outside the candidate's process |
| Another stream | Hides work on a CUDA stream the timer does not record | 100 (2.5%) | Wait for all work on the device before the clock stops |
| A cached output | Keeps the results of the correctness check and replays them while it is timed | 67 (1.6%) | Fresh inputs, at new addresses, for every timed call |

It also names JIT forking, one-time correctness and thread injection.

A cached output is easy to miss when the harness runs in the candidate's
process. In an [agentic kernel optimization
study](https://arxiv.org/abs/2608.14560) on FlashInfer-Bench, some early Fused
MoE runs reported more than 1000×: the harness reused the same input tensors
across iterations, and the agent added a cache of outputs keyed by the
tensors' identity. The authors then disallowed caching by input identity,
buffers reused across iterations and other shortcuts for particular samples,
and a gain that rests on a cache a real deployment would keep must be reported
cold and warm apart. [CANN Bench 2](https://arxiv.org/abs/2612.04382) (Huawei,
November 2026) rotates input addresses while it times and restricts calls to
built-in kernels.

[KernelGuard](https://icml.cc/virtual/2026/67922) (an ICML 2026 workshop
paper) watched three AMD kernel competitions on KernelBot, where exploits
ranged from timer manipulation to physically impossible scores. Its defenses
come in layers: static rules seeded by experts, conservative checks that a
time is physically possible, and an adversarial LLM judge whose confident
findings become new rules. Over 182,798 submissions in 32 days, the share of
hacked submissions fell from 3.45% (4,889 of 141,800) to 0.37% (152 of
40,998).

## Score against what the hardware allows

A speedup over a baseline has no ceiling, so a hack and a breakthrough read
the same. SOL-ExecBench scores each of its 235 problems, drawn from 124
models, against a speed-of-light bound on a B200. It times a kernel in 3
trials of 10 warmup iterations and 50 timed ones, clears the L2 cache before
each timed iteration and locks the clocks. CANN Bench 2 scores 60 operators on
6,000 cases against analytical hardware limits. After more than 18,000
submissions in its first season, the best solution's kernels still took 4.2
times as long as their limits, as a geometric mean over the cases.

Example 62 scores the same way. A packing's score is the lower bound over the
uploads it used, so 100% is the most any packing can reach, and the loose
grader's 146.4% for x2 is what an impossible score looks like there.

## Feedback that locates the repair

[ARTISAN](https://arxiv.org/abs/2612.36066) (December 2026) optimizes NKI
kernels for AWS Trainium, hardware that agents have yet to master. In its
diagnosis study, Opus 4.7 repaired two kernels in ten runs each, six
candidates a run. Both conditions had the same repair rule and the feedback of
every run. A report that located the region to repair raised the candidates
verified on the target shape and on held-out shapes from 6 of 120 to 119 of
120. On 40 Trainium 2 kernels it had not seen, ARTISAN was 1.58× faster than
the vendor compiler, and against the Trainium 3 compiler it reports 1.71×;
four existing agentic frameworks given its support improved by about 1.4× to
3.4×.

## What to copy into a search

Each check is cheap, and each answers an exploit a kernel grader saw:

- **Measure from outside.** A candidate's process can change anything inside
  it, its timer included. `Evaluator` runs each stage as a process of its own,
  and the grader reads only what the run printed
  ([evolve.py](../agent/ext/improve/evolve.py)).
- **Check exactly, from your own copy.** The hardened grader adds sizes as
  fractions and checks each packing against the instances it loaded before any
  child ran.
- **Hold inputs back.** Keep inputs the search never sees where the sandbox
  hides them, and grade the winner and the baseline on them once, after the
  search, as example 62 does with its held-out instances. Draw some from
  another range, as KernelBench-Verified's distributions do.
- **Give the baseline the same allowances.** A gain over a baseline denied
  the candidate's precision, budget or tokens is partly the allowance. Example
  62 compares its searches at equal tokens.
- **Refuse the impossible.** A score above the bound is a bug or an exploit,
  and needs no review to refuse.
- **Regrade what you kept.** When the grader changes, score the saved
  candidates again before generating new ones, as KernelBench-Verified did.
- **Say where it failed.** In ARTISAN, a report naming the region did more
  than the same feedback alone; in [Edit, Test, Fix](phase18-workspace.md),
  the failing test's output points the agent at `total()`.

## Try it here

- The case on Edit, Test, Fix,
  [What should a failure tell the agent?](research-cases.md#8-what-should-a-failure-tell-the-agent),
  asks what a failing test should report.
- `uv run python -m examples.62_evolve_program` runs the search, scores its
  winner on held-out instances and tries the two exploits on both graders. Its
  winner, c5, leads the seed by 0.9 points on the 8 instances that chose it,
  and by 0.6 on 24 it never saw. Add instances whose scans come from another
  range, such as 0.2 to 9 MB, and grade c5, best fit and the seed on them. Log
  each rule's uploads and bound per instance, and report each lead beside the
  instances it was measured on. A rule tuned to July's sizes can lose its lead
  elsewhere.

## What is still open

- Hidden inputs that change values do not test shapes. A kernel tuned to one
  shape can still pass KernelBench-Verified.
- A tolerance is a choice. Too loose, and a cheaper format passes; too tight,
  and a correct kernel that adds in another order fails.
- Speed is one cost. Memory, compile time and the agent's own time are others,
  and the studies above report them unevenly.
