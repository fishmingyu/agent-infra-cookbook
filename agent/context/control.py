"""Optional runtime control checkpoints; providers bind storage to the actual Session and invocation.

The record is context-control data, separate from conversation roles and current Run accounting. A checkpoint
load crosses a storage boundary: validate its versioned shape before restoring it. Credentials, execution
stacks and run context do not belong in this record.
"""

from typing import Protocol

from agent.context.configuration import check_record
from agent.context.session import RATIO_LIMITS


class ControlCheckpoint(Protocol):
    """Persist control transitions for one owned input; load returns a record or None on its first invocation.

    A loaded record contains state plus an optional ready generation view. save commits before returning;
    failures stop the run. The owner checks history ancestry, configuration, revisions and model positions.
    load's envelope contains state, pending_generation ({view, request} or None), pending_tool and sequence,
    and may say with summary_step whether a model step already fixed a pending summary's prefix; without it
    the prefix is rebuilt.
    """

    def identity(self) -> dict: ...
    def load(self, history: list[dict], *, validate_background=None) -> dict | None: ...
    def save(self, history: list[dict], state: dict) -> None: ...


def check_control_state(value: dict) -> dict:
    """Validate a version-one/two control record from storage; raise ValueError on unsupported or broken state."""
    def fail():
        raise ValueError('invalid stored runtime control state')

    def integer(n, minimum=0):
        return type(n) is int and n >= minimum

    def messages(items):
        return isinstance(items, list) and all(isinstance(m, dict) and isinstance(m.get('role'), str) for m in items)

    def prefix(item):
        return (isinstance(item, dict) and isinstance(item.get('model'), str)
                and messages(item.get('messages'))
                and ('tools' not in item or isinstance(item['tools'], list)))

    required = {'version', 'definitions', 'has_response', 'phase', 'reported', 'answered_model',
                'sent', 'windows', 'gave_up', 'checked', 'last', 'summary', 'ready_request',
                'logical_turn', 'turn_open', 'overflow_used'}
    if (not isinstance(value, dict) or not required <= value.keys()
            or type(value['version']) is not int or value['version'] not in (1, 2)):
        fail()
    configuration = value.get('configuration')
    if configuration is not None:
        if not isinstance(configuration, dict) or set(configuration) != {'model', 'context', 'extensions'}:
            fail()
        for role, record in configuration.items():
            if record is not None:
                if not isinstance(record, dict) or record.get('role') != role:
                    fail()
                check_record(record)
    if value['version'] == 2:
        if 'background_job' not in value:
            fail()
        background = value['background_job']
        if background is not None and (not isinstance(background, dict)
                or set(background) != {'handle', 'reported'} or not isinstance(background['handle'], dict)
                or not background['handle'] or type(background['reported']) is not bool):
            fail()
    elif 'background_job' in value:
        fail()
    if (not integer(value.get('definitions')) or type(value.get('has_response')) is not bool
            or not integer(value['logical_turn']) or type(value['turn_open']) is not bool
            or type(value['overflow_used']) is not bool
            or value.get('phase') not in ('idle', 'ready', 'received', 'summary')
            or value.get('reported') is not None and not isinstance(value['reported'], dict)
            or value.get('answered_model') is not None and not isinstance(value['answered_model'], str)
            or value.get('sent') is not None and not messages(value['sent'])):
        fail()
    windows, gave_up, checked = value.get('windows'), value.get('gave_up'), value.get('checked')
    if (not isinstance(windows, dict) or any(not isinstance(k, str) or n is not None and not integer(n, 1)
                                             for k, n in windows.items())
            or not isinstance(gave_up, list) or any(not integer(n, 1) for n in gave_up)
            or checked is not None and (not isinstance(checked, list) or len(checked) != 2
                                         or checked[0] is not None and not integer(checked[0], 1)
                                         or not integer(checked[1]))):
        fail()
    sizing = value.get('sizing')  # what sizes requests; a record saved before it existed has none
    if sizing is not None and (not isinstance(sizing, dict)
            or set(sizing) != {'ratios', 'stated', 'hooked', 'request_model', 'request_tokens', 'measured_at',
                               'last_tokens', 'last_prompt'}
            or not isinstance(sizing['ratios'], dict)
            or any(type(n) not in (int, float) or not RATIO_LIMITS[0] <= n <= RATIO_LIMITS[1]
                   for n in sizing['ratios'].values())
            or type(sizing['hooked']) is not int or not isinstance(sizing['request_model'], str)
            or not integer(sizing['request_tokens'])
            or any(sizing[name] is not None and not integer(sizing[name], 1)
                   for name in ('stated', 'measured_at', 'last_tokens', 'last_prompt'))):
        fail()
    last = value.get('last')
    if last is not None and (not isinstance(last, dict) or not prefix(last.get('request'))
                             or not messages(last.get('sent'))):
        fail()
    if value['ready_request'] is not None and not prefix(value['ready_request']):
        fail()
    summary = value.get('summary')
    if (value['phase'] == 'summary') != (summary is not None):
        fail()
    if summary is not None:
        fields = {'items', 'window', 'extra', 'source', 'stage', 'past_usage', 'resume_view',
                  'size', 'after_definitions', 'prefix', 'plan', 'overflow'}
        if (not isinstance(summary, dict) or not fields <= summary.keys() or not messages(summary.get('items'))
                or not (integer(summary.get('window'), 1)
                        or summary.get('window') is None and summary.get('source') == 'overflow')
                or not integer(summary.get('extra'))
                or summary.get('source') not in ('prepare', 'recheck', 'overflow')
                or summary.get('stage') not in ('prefix', 'transcript')
                or not isinstance(summary.get('past_usage'), list)
                or not messages(summary.get('resume_view'))
                or summary.get('size') is not None and not integer(summary['size'])
                or summary.get('after_definitions') is not None and not integer(summary['after_definitions'])
                or summary.get('prefix') is not None and not prefix(summary['prefix'])):
            fail()
        if 'model' in summary and (not isinstance(summary['model'], str) or not summary['model'].strip()):
            fail()
        plan = summary.get('plan')
        if (not isinstance(plan, dict) or not {'view', 'split', 'prompt', 'max_tokens', 'omitted'} <= plan.keys()
                or not messages(plan.get('view')) or not messages(plan.get('prompt'))
                or not integer(plan.get('split')) or plan['split'] > len(plan['view'])
                or not integer(plan.get('omitted'))
                or plan.get('max_tokens') is not None and not integer(plan['max_tokens'], 1)):
            fail()
        error = summary.get('overflow')
        if (summary['source'] == 'overflow' and (not isinstance(error, dict)
                or not isinstance(error.get('message'), str)
                or error.get('requested') is not None and not integer(error['requested'], 1)
                or error.get('window') is not None and not integer(error['window'], 1))):
            fail()
        cause = error.get('cause') if isinstance(error, dict) else None
        if cause is not None and (not isinstance(cause, dict) or not integer(cause.get('status'))
                                  or not isinstance(cause.get('body'), str)
                                  or not isinstance(cause.get('message'), str)):
            fail()
    if value['phase'] == 'ready' and (value['sent'] is None or value['ready_request'] is None):
        fail()
    if value['phase'] != 'idle' and (not value['turn_open'] or value['logical_turn'] < 1):
        fail()
    return value
