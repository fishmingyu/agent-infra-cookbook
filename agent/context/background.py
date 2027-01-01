"""A host-installed background summary driver; workers never own the live source Session.

Descriptors and configuration are JSON control data, not credentials or an execution stack. pending/status
and receipt are passive. start admits the exact prepared snapshot; collect explicitly drives summary phases
and publishes on the coordinator. A cold owner requires separate explicit host recovery before continuing.
"""

from typing import Protocol

from agent.context.compaction import CompactionPlan


class SummaryDriver(Protocol):
    """Supply persistent summary ownership while the runtime retains thresholds, request ordering and Run data.

    start returns an immutable source-bound handle without dispatch; a control owner saves that handle first.
    ratio is the reported tokens per estimated token that `plan` and `reserve_tokens` were judged with.
    status reports ready/blocked plus actual summary reports. collect may return None until ready, or an outcome
    with applied/stored/unkept/added, reports and the checked source receipt. wait remains cancellable. Receipt
    verification grants no model retry or authority to change a prepared generation's history point.
    """

    def configuration(self) -> dict: ...
    def control_owner(self, handle: dict) -> dict | None: ...
    def pending(self, source) -> dict | None: ...
    def start(self, source, *, snapshot: list[dict], plan: CompactionPlan, model: str, window: int,
              prefix: dict | None, reserve_tokens: int, owner: dict | None = None,
              ratio: float = 1.0, output_limit: int | None = None,
              summary_window: int | None = None) -> dict | None: ...
    def status(self, source, handle: dict) -> dict: ...
    def schedule(self, source, handle: dict) -> None: ...
    def receipt(self, source, handle: dict) -> dict | None: ...
    def collect(self, source, handle: dict, *, wait=False, cancel=None, before_publish=None) -> dict | None: ...
