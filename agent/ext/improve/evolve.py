"""Evolve code against a fixed evaluator: candidates, an archive, SEARCH/REPLACE diffs and a sandboxed grader.

The loop of FunSearch, AlphaEvolve and the Darwin Gödel Machine, in miniature. A model reads one or more parents
with their scores and answers with a diff; the child it makes is written to a directory of its own and run there
under a sandbox: no network, a timeout, writes only to that directory, and the grader's files and the search's
records hidden where the sandbox can hide paths. A grader in this process reads what the run printed and scores
it, stage by stage, or refuses it. Only a child every stage scores can enter the program database, an `Archive` of
everything kept or a MAP-Elites grid, `Elites`, of the best of each kind; every child, kept or refused, is one line
of the lineage.

    evaluator = Evaluator(runs, sandbox, "program.py", "{python} -I program.py", hidden=(grader_dir, records))
    seed = evaluator.evaluate(Candidate("c0", code), stages)
    search = Search(client, model, seed, evaluator, stages, prompt, parents=2, lineage=records / "lineage.jsonl")
    search.run(ledger=TokenLedger(records / "tokens.db", "evolution", 20_000))  # until the allowance refuses one
    search.archive.best()

The grader, its stages and what each refuses belong to the caller: it knows what a right answer is. Run nothing a
model wrote outside a sandbox you trust, one whose `isolated` is true, never one `choose("auto")` fell back to;
see docs/phase24-evolve-programs.md for what each backend guarantees.
"""

import hashlib
import json
import math
import random
import re
import shlex
import shutil
import sys
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Callable, Hashable

from agent.errors import TokenBudgetExceeded
from agent.ext.evaluation.budget import TokenLedger, usage_tokens
from agent.model.attempts import observer_series
from agent.model.extract import extract_response
from agent.tools.shell.command import run as run_command
from agent.tools.shell.sandbox import Policy, Sandbox

EVOLVE_BLOCK = ("# EVOLVE-BLOCK-START", "# EVOLVE-BLOCK-END")  # a diff may change only the lines between these
DIFF = re.compile(r"<<<<<<< SEARCH\n(.*?)\n=======\n(.*?)>>>>>>> REPLACE", re.S)
FILE_NAME = re.compile(r"[A-Za-z0-9_][A-Za-z0-9_.-]*")  # a file the evaluator writes: a plain name, no path


class Refused(Exception):
    """A grader's refusal of one run of a candidate; its message says why."""


class DiffError(ValueError):
    """A diff that does not apply: no blocks, a SEARCH text found 0 or 2+ times, or one outside the evolve block."""


@dataclass
class Candidate:
    """One version of the code: its text, where it came from, what proposing it cost and what the grader said."""

    id: str
    code: str
    parent: str | None = None
    generation: int = 0
    inspirations: list[str] = field(default_factory=list)  # the other parents the model read beside `parent`
    tokens: int = 0     # the proposal request's tokens, as its usage reported them
    diff: str = ""      # the model's answer, applied to the parent's code
    scores: dict[str, float] = field(default_factory=dict)  # stage name -> score, in the order the stages ran
    feedback: dict[str, object] = field(default_factory=dict)  # stage name -> what its grader said beside the score
    status: str = "proposed"  # then "kept" or "refused"
    stage: str = ""     # the stage that refused it; "diff" or "archive" if it never ran; "elite" if it lost its cell
    reason: str = ""

    @property
    def score(self) -> float | None:
        """The last stage's score of a kept candidate, which the archive ranks by."""
        return list(self.scores.values())[-1] if self.status == "kept" and self.scores else None

    def record(self) -> dict:
        return asdict(self)


def apply_diff(code: str, diff: str, *, block: tuple[str, str] | None = EVOLVE_BLOCK) -> str:
    """Apply the SEARCH/REPLACE blocks of `diff` to `code`, in order, and return the new code.

    Each block is AlphaEvolve's form: `<<<<<<< SEARCH`, the lines to find, `=======`, the lines to put there,
    `>>>>>>> REPLACE`. A SEARCH text must occur exactly once, as the workspace tools' edit_file requires. With
    `block`, a pair of marker lines that `code` holds once each, a SEARCH text must lie between them and the
    markers must survive, so the code around the block stays as the harness wrote it. Raises DiffError.
    """
    edits = DIFF.findall(diff)
    if not edits:
        raise DiffError("the answer holds no SEARCH/REPLACE block")
    for search, replace in edits:
        if not search.strip():
            raise DiffError("a SEARCH text is empty")
        found = code.count(search)
        if found != 1:
            raise DiffError(f"a SEARCH text occurs {found} times, not once: {search.splitlines()[0][:60]!r}")
        at = code.index(search)
        if block is not None:
            start, end = _block(code, block)
            if at < start or at + len(search) > end:
                raise DiffError(f"a SEARCH text lies outside the evolve block: {search.splitlines()[0][:60]!r}")
        code = code[:at] + replace.removesuffix("\n") + code[at + len(search):]
        if block is not None:
            _block(code, block)
    return code


def _block(code: str, block: tuple[str, str]) -> tuple[int, int]:
    """Where the text between the block's two marker lines starts and ends; DiffError unless each occurs once."""
    first, last = block
    if code.count(first) != 1 or code.count(last) != 1 or code.index(first) > code.index(last):
        raise DiffError(f"the code must hold {first!r} and then {last!r}, once each")
    return code.index(first) + len(first), code.index(last)


class Archive:
    """The candidates the grader kept, and the choice of parents among them.

    A parent is drawn with weight score / (1 + children), a simpler form of the Darwin Gödel Machine's rule: a
    high score makes a candidate likely, and every child already proposed from it makes it less so, so one good
    line does not take every turn and a refused child still counts against its parent. `size` keeps only that
    many of the best; FunSearch keeps islands of them, one small pool is enough here.
    """

    def __init__(self, size: int | None = None):
        if size is not None and size < 1:
            raise ValueError("an archive needs room for at least one candidate")
        self.size = size
        self.candidates: list[Candidate] = []
        self.children: dict[str, int] = {}  # candidate id -> children proposed from it

    def add(self, candidate: Candidate) -> None:
        """Keep `candidate`, a kept one with a score; None, since every kept candidate enters (`size` may drop it)."""
        if candidate.score is None:
            raise ValueError(f"only a kept candidate with a score enters the archive, not {candidate.id}")
        self.candidates.append(candidate)
        self.candidates.sort(key=lambda kept: -kept.score)  # stable: an earlier one keeps its place on a tie
        del self.candidates[self.size or len(self.candidates):]

    def best(self) -> Candidate:
        return self.candidates[0]

    def copy_of(self, code: str) -> str | None:
        """The id of a candidate here with exactly this code, which a child need not be graded to match."""
        return next((kept.id for kept in self.candidates if kept.code == code), None)

    def choose(self, rng: random.Random, k: int = 1) -> list[Candidate]:
        """Up to `k` distinct parents, drawn one after another with weight score / (1 + children)."""
        pool, chosen = list(self.candidates), []
        while pool and len(chosen) < k:
            weights = [max(kept.score, 0) / (1 + self.children.get(kept.id, 0)) for kept in pool]
            pick = rng.choices(pool, weights=weights if any(weights) else None)[0]
            chosen.append(pick)
            pool.remove(pick)
        return chosen

    def __len__(self) -> int:
        return len(self.candidates)

    def __iter__(self):
        return iter(self.candidates)


class Elites:
    """A MAP-Elites grid: the best candidate of each kind, and parents drawn evenly from the kinds.

    `cell(candidate)` says which kind a kept candidate is, from what it did rather than how well: where a route
    ends, how full a packing leaves its uploads, read from its feedback. Any hashable value names a cell. A
    candidate takes an empty cell, or the cell of an elite it scores higher than, and stays out otherwise. Parents
    are drawn from the occupied cells with equal weight, so a kind that scores low gets as many turns as the best
    one: a stepping stone toward a better kind is kept and used, where a pool ranked by score loses it. This is
    Mouret and Clune's MAP-Elites; AlphaEvolve's program database is inspired by it and by FunSearch's islands.
    """

    def __init__(self, cell: Callable[[Candidate], Hashable]):
        self.cell = cell
        self.cells: dict[Hashable, Candidate] = {}  # cell -> its elite, in the order the cells were first filled
        self.children: dict[str, int] = {}  # candidate id -> children proposed from it, as Search counts them
        self.graded: dict[str, str] = {}  # code -> the first candidate offered with it, kept or not

    def add(self, candidate: Candidate) -> str | None:
        """Make `candidate` its cell's elite; None when it is, or why it stays out: the elite that scores as high."""
        if candidate.score is None:
            raise ValueError(f"only a kept candidate with a score enters the grid, not {candidate.id}")
        self.graded.setdefault(candidate.code, candidate.id)
        where = self.cell(candidate)
        elite = self.cells.get(where)
        if elite is not None and elite.score >= candidate.score:
            return f"cell {where} holds {elite.id}, which scores {elite.score:g}"
        self.cells[where] = candidate
        return None

    def best(self) -> Candidate:
        return max(self.cells.values(), key=lambda elite: elite.score)  # the first filled cell wins a tie

    def copy_of(self, code: str) -> str | None:
        """The first candidate offered with exactly this code, an elite or not: a child with it need not run again."""
        return self.graded.get(code)

    def choose(self, rng: random.Random, k: int = 1) -> list[Candidate]:
        """Up to `k` elites of distinct cells, every occupied cell as likely as any other, whatever its score."""
        elites = list(self.cells.values())
        return rng.sample(elites, min(k, len(elites)))

    def __len__(self) -> int:
        return len(self.cells)

    def __iter__(self):
        return iter(sorted(self.cells.values(), key=lambda elite: -elite.score))


@dataclass(frozen=True)
class Stage:
    """One stage of an evaluation: the inputs written for it and the grader that reads its run.

    `grade(result)` gets run_command's result (exit_code, stdout, stderr, timed_out) and returns a score, or a
    score and feedback, such as the lines a tool got wrong, kept on the candidate for the next prompt; it raises
    Refused to refuse the run. A score under `minimum`, or one that is nan or infinite, refuses the candidate there,
    so the later, larger stages never run: AlphaEvolve's cascade, a quick smoke test before the full score.
    """

    name: str
    files: dict[str, str]
    grade: Callable[[dict], float | tuple[float, object]]
    minimum: float = float("-inf")


class Evaluator:
    """Runs each candidate in `root/<id>/` under `sandbox`, one process per stage, and grades it in this process.

    Before a stage the directory is emptied and holds only the candidate's code, as `filename`, and the stage's
    files; `command` runs there, with `{python}` standing for this Python (python3 in a Docker image). The run's
    Policy makes the directory its workspace and the only place it may write, with no network, and hides `hidden`
    paths where the sandbox can (bwrap, Seatbelt and Docker): the grader's files, and the lineage and token ledger
    a search writes, which Seatbelt would otherwise leave writable in the temporary directories. The `none` backend
    confines nothing but the time: there the hidden paths stay readable and writable, and the evaluator can only
    notice afterwards that one changed, which refuses the candidate but undoes nothing. Either way the grader reads
    nothing the candidate wrote but what its run printed.
    """

    def __init__(self, root: Path, sandbox: Sandbox, filename: str, command: str, *, hidden: tuple[Path, ...] = (),
                 timeout: float = 10.0):
        if not FILE_NAME.fullmatch(filename):
            raise ValueError(f"filename must be a plain file name, not {filename!r}")
        self.root, self.sandbox, self.filename, self.timeout = Path(root).resolve(), sandbox, filename, timeout
        self.hidden = tuple(Path(path).resolve() for path in hidden)
        for path in self.hidden:
            if path.is_relative_to(self.root) or self.root.is_relative_to(path):
                raise ValueError(f"a hidden path must lie outside the candidates' directories: {path}")
        python = "python3" if sandbox.name == "docker" else shlex.quote(sys.executable)
        self.command = command.replace("{python}", python)
        self.hides = sandbox.isolated  # whether the hidden paths are out of a candidate's reach, not only watched

    def evaluate(self, candidate: Candidate, stages: list[Stage]) -> Candidate:
        """Grade `candidate` stage by stage until one refuses it; it comes back kept or refused, with its scores."""
        for stage in stages:
            try:
                score = stage.grade(self.run(candidate, stage))
                if isinstance(score, tuple):
                    score, candidate.feedback[stage.name] = score
                if not math.isfinite(score):  # nan is under no minimum, and parents are drawn by score
                    raise Refused(f"scored {score:g}, not a finite number")
                candidate.scores[stage.name] = score
                if score < stage.minimum:
                    raise Refused(f"scored {score:g}, under the {stage.minimum:g} this stage needs")
            except Refused as error:
                candidate.status, candidate.stage, candidate.reason = "refused", stage.name, str(error)
                return candidate
        candidate.status = "kept"
        return candidate

    def run(self, candidate: Candidate, stage: Stage) -> dict:
        """One stage's run of `candidate`; Refused if a hidden path changed while it ran."""
        directory = self.root / candidate.id
        directory.mkdir(parents=True, exist_ok=True)
        for item in directory.iterdir():  # empty it, but keep the directory: a container may have it mounted
            shutil.rmtree(item) if item.is_dir() and not item.is_symlink() else item.unlink()
        for name, text in {self.filename: candidate.code, **stage.files}.items():
            if not FILE_NAME.fullmatch(name):
                raise ValueError(f"a stage file must be a plain file name, not {name!r}")
            (directory / name).write_text(text, encoding="utf-8")
        policy = Policy(directory, writable=True, deny_read=self.hidden if self.hides else ())
        before = digest(self.hidden)
        result = run_command(self.command, self.sandbox, policy, timeout=self.timeout)
        if digest(self.hidden) != before:
            raise Refused("a file the grader owns changed while the candidate ran")
        return result


def digest(paths: tuple[Path, ...]) -> str:
    """A SHA-256 over every file under `paths`, with its path, so any change, addition or removal shows."""
    hashed = hashlib.sha256()
    for root in paths:
        files = sorted(item for item in root.rglob("*") if item.is_file()) if root.is_dir() else [root]
        for file in files:
            hashed.update(str(file).encode() + b"\0")
            hashed.update(file.read_bytes() if file.exists() else b"(missing)")
            hashed.update(b"\0")
    return hashed.hexdigest()


def propose(client, model: str, messages: list[dict], *, max_tokens: int) -> tuple[str, int]:
    """Ask the model once; return its answer's text and the tokens its usage reports (0 when it reports none)."""
    response = extract_response(client.chat(messages=messages, model=model, max_tokens=max_tokens))
    return response["content"] or "", usage_tokens(response["usage"])[0] or 0


def _paired(first, second):
    """One attempt observer from two: `first` admits an attempt before `second`, and each receipt call goes to both.
    The client's own observer is `second`, so a search's ledger wraps it and never replaces it; with none, `first`."""
    if second is None:
        return first

    class Paired:
        def __call__(self, body):
            one = first(body)
            try:
                two = second(body)
            except BaseException:
                try:
                    one.record(None, complete=False)
                except BaseException:
                    pass
                raise
            return _Receipts((one, two))

        def new_series(self):
            return _paired(observer_series(first), observer_series(second))

    return Paired()


class _Receipts:
    """Two attempt receipts as one: a call goes to each receipt that has the method, and the first error is raised
    after both have been called."""

    METHODS = ("record", "observe", "finish", "outcome", "response", "line")

    def __init__(self, receipts):
        self.receipts = [receipt for receipt in receipts if receipt is not None]

    @property
    def id(self):
        return next((receipt.id for receipt in self.receipts if getattr(receipt, "id", None) is not None), None)

    def __getattr__(self, name):
        calls = [getattr(receipt, name) for receipt in self.receipts if hasattr(receipt, name)]
        if name not in self.METHODS or not calls:
            raise AttributeError(name)

        def call(*args, **kwargs):
            failure = None
            for each in calls:
                try:
                    each(*args, **kwargs)
                except BaseException as error:
                    failure = failure or error
            if failure is not None:
                raise failure
        return call


def write_lineage(path: Path, candidate: Candidate) -> None:
    """Append `candidate` as one JSON line: with its parent and diff, any version can be read, rebuilt or undone."""
    with open(path, "a", encoding="utf-8") as file:
        file.write(json.dumps(candidate.record(), ensure_ascii=False) + "\n")


class Search:
    """An evolutionary search: each step chooses parents, asks the model for a diff and grades the child.

    `seed` is a candidate the evaluator kept; it starts the archive, an `Archive` unless an `Elites` grid is
    given. `prompt(parents)` builds a request's messages, and the diff in the answer applies to parents[0], the
    others being there to read. `parents` is how many the archive chooses each step; 0 asks every time from the
    seed alone, which is independent sampling.
    Steps are numbered from `first`, so two searches over one seed name their children apart.
    """

    def __init__(self, client, model: str, seed: Candidate, evaluator: Evaluator, stages: list[Stage],
                 prompt: Callable[[list[Candidate]], list[dict]], *, parents: int = 2,
                 archive: Archive | Elites | None = None,
                 lineage: Path | None = None, rng: int = 0, max_tokens: int = 512, prefix: str = "c", first: int = 1,
                 block: tuple[str, str] | None = EVOLVE_BLOCK):
        if parents < 0:
            raise ValueError("parents must be 0, for independent sampling, or more")
        if max_tokens < 1:
            raise ValueError("max_tokens must be positive")
        self.client, self.model, self.seed, self.evaluator, self.stages = client, model, seed, evaluator, stages
        self.prompt, self.parents, self.lineage = prompt, parents, lineage
        self.max_tokens, self.block = max_tokens, block
        self.archive = archive if archive is not None else Archive()
        if seed not in self.archive:
            self.archive.add(seed)
        self.rng, self.prefix, self.number = random.Random(rng), prefix, first
        self.children: list[Candidate] = []  # every child this search proposed, kept or refused, in order

    def step(self, client=None) -> Candidate:
        """Propose one child from the chosen parents, grade it, keep it if every stage scored it, and record it.

        A diff that does not apply, or a child whose code the archive already holds, is refused before any run; a
        child the grader kept is refused at `elite` when its cell in an `Elites` grid holds one that scores as high.
        """
        parents = self.archive.choose(self.rng, self.parents) if self.parents else [self.seed]
        text, tokens = propose(client or self.client, self.model, self.prompt(parents), max_tokens=self.max_tokens)
        parent = parents[0]
        child = Candidate(f"{self.prefix}{self.number}", parent.code, parent.id, parent.generation + 1,
                          [other.id for other in parents[1:]], tokens, text)
        self.number += 1
        self.archive.children[parent.id] = self.archive.children.get(parent.id, 0) + 1
        try:
            child.code = apply_diff(parent.code, text, block=self.block)
        except DiffError as error:
            child.status, child.stage, child.reason = "refused", "diff", str(error)
        else:
            same = self.archive.copy_of(child.code)
            if same is not None:  # nothing new to learn, so no sandbox run
                child.status, child.stage, child.reason = "refused", "archive", f"the same code as {same}"
            else:
                self.evaluator.evaluate(child, self.stages)
        if child.status == "kept":
            beaten = self.archive.add(child)
            if beaten is not None:
                child.status, child.stage, child.reason = "refused", "elite", beaten
        if self.lineage is not None:
            write_lineage(self.lineage, child)
        self.children.append(child)
        return child

    def run(self, *, ledger: TokenLedger | None = None, steps: int | None = None) -> list[Candidate]:
        """Step until `steps` children, or until `ledger` cannot reserve the next request; return those children.

        Every request reserves its estimated tokens in `ledger` before it is sent and settles what its usage
        reports, so two searches given equal allowances are compared at equal tokens.
        """
        if ledger is None and steps is None:
            raise ValueError("give a ledger, a number of steps or both, or the search never stops")
        client = self.client.with_observer(lambda current: _paired(ledger.observer(self.prefix), current)) \
            if ledger else self.client
        made = []
        while steps is None or len(made) < steps:
            try:
                made.append(self.step(client))
            except TokenBudgetExceeded:
                break
        return made
