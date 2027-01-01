# Shared model budget reference

The [phase guide](../phase16-trajectory.md) starts with the question: can two
workers spend the same remaining tokens?

## Scope and contract

`TokenLedger(path, scope, max_tokens)` owns one persistent token allowance. Every
parent, summary and child client that binds its observer to that scope shares
the same reservations. SQLite transactions serialize admission across threads
and processes. Reopening a scope requires the same limit; a new scope is a new
allowance, not a continuation of the old one.

The scope reaches only the processes that open the same file on one machine,
including containers there that mount it. A child on another machine, or in a
container without that file, is outside the allowance. Do not put the ledger on
a network file system: SQLite's file locking is not reliable there (see the
[SQLite FAQ](https://www.sqlite.org/faq.html#q5)), so two hosts could both admit
against the same remaining tokens. Sharing one allowance across machines needs a
ledger behind a server that every machine reaches.

Before a request is sent, its observer reserves the estimated input plus the
requested output cap, then marks the reservation started. Known usage settles
the attempt and frees the part of the reservation it did not use. A reservation
can be released only before it starts: once started, it is not released just
because its caller stopped waiting.

Missing, invalid or incomplete usage makes an attempt uncertain and freezes new
admission for the scope. Known partial usage is retained as a lower bound. A
contradictory report freezes admission even while its stream is still active. A
trusted host must reconcile it from external evidence, with an actor and reason;
neither a timeout nor a failed connection proves zero cost. Recovery fences a
lost worker's receipt so a late completion cannot overwrite that resolution.

The native client's observer runs for each HTTP attempt, including retries.
Known reported usage on a failed HTTP response is charged before another attempt
can reserve. Unknown usage prevents that retry. A stream reserves only when
iteration starts; closing it before its terminal usage retains uncertainty.

Completed reservations survive process exit. Unfinished ones are not reclaimed
by a timer: host recovery releases an unstarted reservation or marks a started
one uncertain. The ledger stores counts and labels, not prompts or tool results.

Token estimates can be wrong. Usage above its reservation is recorded in
full, even above the allowance; later admission stops. This is admission control
over a declared scope, not an exact tokenizer or a hard provider billing ceiling.
Provider retries hidden inside an unrelated custom client are outside this
observer's contract. Native `DecisionClient(on_attempt=...)` uses the same
receipt protocol with its own explicit binding; a chat observer does not
implicitly cover another API. See [native admission](decisions.md#share-native-decision-admission-with-chat).

## API

```python
from agent import Agent, Client
from agent.ext.evaluation.budget import TokenLedger

ledger = TokenLedger('tokens.db', 'job-41', 50_000)
client = Client(on_attempt=ledger.observer('parent+summaries'))
parent = Agent(client=client)
# Bind child clients to the same ledger, or pass this client to Subagents.
result = parent.run('Inspect the repository.', max_tokens=1000)
print(ledger.snapshot())
```

| Call | Contract |
| --- | --- |
| `TokenLedger(path, scope, max_tokens)` | Persist one immutable allowance. Operations open independent SQLite connections. |
| `observer(label, reserve_output=256, estimate=estimate_input)` | Callback for `Client`, `ScriptedClient` or native `DecisionClient` via `on_attempt`. Every admitted physical attempt has its own receipt. |
| `reserve(tokens, label=..., model='')` | Atomically hold tokens; `TokenBudgetExceeded` for insufficient capacity, `ConfigError` for unresolved usage. Return a revision-bound `Reservation`. |
| `Reservation.start()` | Commit that dispatch may begin. Recovery or release invalidates an older receipt. |
| `Reservation.release()` | Return only an unstarted reservation. It cannot release an active or uncertain attempt. |
| `Reservation.record(usage, complete=True)` | Record a single response's usage and finish the attempt, in one transaction. The usage must give `total_tokens`, or both prompt and completion counts, or both input and output counts. |
| `Reservation.observe(usage)` / `finish(complete=True)` | Streaming: save each usage report as a lower bound; only a complete, consistent sequence settles. A later report that is smaller or invalid cannot erase an earlier bound. |
| `recover(id, revision, actor=..., reason=...)` | Trusted host: fence a lost owner, releasing an unstarted reservation or making an active one uncertain. |
| `resolve(id, revision, tokens, actor=..., reason=...)` | Trusted host: settle uncertainty using external evidence. The count cannot erase a known usage lower bound. |
| `snapshot()` / `attempts()` / `events()` | Atomic scope totals, attempt records and committed transition evidence. No prompt, key, tool output or assistant text is stored. |

The default input estimate includes outgoing messages, tools and output schemas.
It excludes the requested output cap and adds that cap separately. When a
request has no explicit cap, `reserve_output` is an estimate; it does not add a
cap to the wire request. `estimate(body)` may supply a model-specific estimate.
The callback sees a copy of the request body, without connection keys.
Cached tokens are not subtracted from reported total tokens.

`prompt_tokens` and `input_tokens` must count every input token, cached ones
included. OpenAI's Chat Completions and Responses APIs report them that way,
with cached tokens as a detail inside the count. Anthropic's Messages API does
not: its `input_tokens` is the uncached input only, and
`cache_creation_input_tokens` and `cache_read_input_tokens` are reported beside
it. The native `Client` speaks only `chat/completions`; a client for the Messages
API adds those two fields to `input_tokens` before usage reaches the ledger, or
cached input goes uncounted and the scope admits more than its allowance.

`Client` calls its observer on every retry, after local request construction
and before network I/O. An admission exception prevents that attempt entirely.
`ScriptedClient` supplies the same seam for offline tests. Custom clients must
explicitly honor this protocol; wrapping a client that hides its own requests
does not give visibility into those requests.

The run-local [`Budget`](trajectory.md#budget) hook checks one run's reported
usage. Its `choose=` and `windows=` options are deprecated: route with
`Agent(route=...)`, and context control owns model windows. A ledger does not add
shared usage to each child's `Run` or double-count a summary when the runtime
later collects it. Create or reopen the scope deliberately across evaluation
trials; the ledger is not reset with a Run.

## A limit the model can see

The ledger is the application's limit. The model is shown no running count: a
request that does not fit is refused before it is sent. Only a parent whose
child was refused reads the figures, in the child's error. Showing the model a
limit is a separate decision, and the number changes what it does even when
nothing enforces it. [Anthropic](https://claude.dev/blog/unhobbling-agent-harnesses/)
(8 December 2026) gave Claude a countdown from 6,000 tokens for a shift of 12
support tickets, on a toy benchmark of its own. As it ran low Claude "stopped and
wrote hand-off notes that nothing picked up", and it resolved 37 of the 90
tickets that came last, five in each of 18 shifts: 41%. Counting down from
40,000 tokens it resolved all 90. The post's advice is to show Claude the real
limits, sized for the task, and to keep hard ones as backstops.

A run that the ledger stops ends between two requests, so its history holds
whole batches: `TokenBudgetExceeded` carries the run as `error.run`, and the
application can store it, report what is done and what is not, or go on under a
new scope. A [Codex user](https://github.com/openai/codex/issues/67649) whose
long goal hit a usage limit (December 2026, open) asked for just that, "a usable
handoff at the boundary: last tested artifact, deployed versus not deployed,
verification still needed, and the next safe action".

## Recovery and verification

SQLite failures propagate and roll back the affected transition. An admitted
request may have happened even if storing its usage fails, so host recovery
retains uncertainty. A live old worker may still complete externally; a receipt
fence protects ledger writes and does not cancel the provider's computation.

Run [the offline example](../../examples/29_shared_budget.py) with
`uv run python -m examples.29_shared_budget`. It uses real child loops, a shared
client observer and the parent's interrupted stream, and ends by printing each
request's reservation and settled usage, the ledger the Shared Budget lesson's
figure plays.

[Contract tests](../../tests/test_shared_budget.py) exercise local HTTP retries,
background prefix summaries, two-thread and two-process contention, process
crashes, a live fenced worker, storage rollback and streaming usage regressions.
The implementation is [budget.py](../../agent/ext/evaluation/budget.py), using the lower
layer's [attempt observation seam](../../agent/model/attempts.py).

## Keep request evidence beside accounting

[RequestJournal](request-evidence.md) can wrap `ledger.observer(...)` through its
`admit=` option. It stores full final bodies in its own opt-in database and links
the accounting receipt id when one is available. Usage and transport callbacks
are both attempted even if one component fails. Closed request evidence can
coexist with an unresolved accounting receipt; recovery remains separate.
Callback errors never cause an HTTP retry of a request that already succeeded.
