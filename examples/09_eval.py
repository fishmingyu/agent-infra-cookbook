"""Phase 5: run versioned tasks several times and report outcomes, pass rates and usage.

With --offline, scripted replies stand in for a model and are written to show
every outcome; the report then checks the harness, not a model.
"""

import argparse
from pathlib import Path

from agent import Agent, load_env
from agent.ext.evaluation.evals import format_report, load_tasks, run_eval
from examples._offline import eval_fixture

TASKS = Path(__file__).resolve().parent.parent / "evals" / "arithmetic.json"

load_env()
parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
parser.add_argument("--offline", action="store_true", help="scripted replies instead of a model")
parser.add_argument("--tasks", type=Path, default=TASKS, help="task file (default: evals/arithmetic.json)")
parser.add_argument("--trials", type=int, default=3, help="runs per task (default: 3)")
parser.add_argument("--record", type=Path, help="append one JSON line per finished trial to this file")
parser.add_argument("--tools", help="replace the default tool registration file")
parser.add_argument("--system-prompt", help="replace the default system prompt file")
args = parser.parse_args()
agent = Agent.from_files(tools_path=args.tools, system_prompt_path=args.system_prompt, compact_at=None)
report = run_eval(agent, load_tasks(args.tasks), trials=args.trials,
                  fixture=eval_fixture if args.offline else None, record=args.record)
print(format_report(report))
