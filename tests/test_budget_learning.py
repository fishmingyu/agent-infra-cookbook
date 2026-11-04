"""The authored browser diagram agrees with public persistent-ledger transitions."""

import json
from pathlib import Path
import shutil
import subprocess
import xml.etree.ElementTree as ET

import pytest

from agent.errors import ConfigError, TokenBudgetExceeded
from agent.ext.budget import TokenLedger


@pytest.mark.skipif(shutil.which('node') is None, reason='Node is needed for the browser/Python comparison')
def test_browser_budget_states_match_real_ledger_transactions(tmp_path):
    vectors, expected = [], []
    for outcome in ['known', 'unknown', 'cancel', 'overrun']:
        for resolved in [False, True]:
            for stage in range(6):
                ledger = TokenLedger(tmp_path / f'{outcome}-{resolved}-{stage}.db', 'demo', 800)
                a = b = None
                if stage >= 1:
                    a = ledger.reserve(500, label='A')
                if stage >= 2:
                    if outcome == 'cancel':
                        a.release()
                    else:
                        a.start()
                        with pytest.raises(TokenBudgetExceeded):
                            ledger.reserve(500, label='B')
                if stage >= 3 and outcome != 'cancel':
                    a.record({'total_tokens': 900 if outcome == 'overrun' else 80}, complete=outcome != 'unknown')
                if stage >= 4:
                    if outcome == 'unknown' and resolved:
                        row = ledger.attempts()[0]
                        ledger.resolve(row['id'], row['revision'], 120, actor='host', reason='fixture provider receipt')
                    try:
                        b = ledger.reserve(500, label='B')
                        b.start()
                    except (ConfigError, TokenBudgetExceeded):
                        pass
                if stage >= 5 and b is not None:
                    b.record({'total_tokens': 220})
                vectors.append({'stage': stage, 'outcome': outcome, 'resolved': resolved})
                rows = [{**{key: row[key] for key in ['state', 'revision', 'reserved', 'reported']}, 'id': row['label']}
                        for row in ledger.attempts()]
                expected.append({'snapshot': ledger.snapshot(), 'rows': rows})
    script = """import {budgetState, budgetFigure} from './book/learn/shared-budget.mjs';
const chunks = []; for await (const chunk of process.stdin) chunks.push(chunk);
const states = JSON.parse(chunks.join('')).map(budgetState);
console.log(JSON.stringify(states.map(s => ({snapshot:s.snapshot,rows:s.rows,figure:budgetFigure(s)}))));
"""
    result = subprocess.run(['node', '--input-type=module', '-e', script],
                            cwd=Path(__file__).resolve().parents[1], input=json.dumps(vectors),
                            capture_output=True, text=True, timeout=15, check=True)
    actual = json.loads(result.stdout)
    for vector, observed, wanted in zip(vectors, actual, expected, strict=True):
        svg = ET.fromstring(observed.pop('figure'))
        assert svg.attrib['viewBox'] == '0 0 1200 700'
        assert svg.find('{http://www.w3.org/2000/svg}title') is not None
        assert observed == wanted, vector
