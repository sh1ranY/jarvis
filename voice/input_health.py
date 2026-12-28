"""Read window microphone health snapshots without opening a device.

This extracts the decision from the desktop startup check. The host supplies
the snapshots, lock state and sampling interval. No restart or unlock action.
"""
from typing import Iterable


def input_sample(status: dict) -> int | str:
    try:
        clients = [c for c in status.get("clients", [])
                   if str(c.get("id", "")).startswith(("web-", "hud-"))]
        if not status.get("linkReady") or not clients:
            return "disconnected"
        if any(c.get("state") in ("listening", "thinking", "speaking") for c in clients):
            return "busy"
        seconds = max(int(c["heardSec"]) for c in clients)
        return seconds if seconds >= 0 else "unknown"
    except (AttributeError, KeyError, TypeError, ValueError, OverflowError):
        return "unknown"


def window_input(health: dict, snapshots: Iterable[dict], *, locked: bool = False) -> str:
    if health.get("wakeEnabled") is False:
        return "off"
    if health.get("hostMicEnabled") is True:
        return "host"
    if health.get("wakeEnabled") is not True:
        return "unknown"
    first = None
    last = "unknown"
    for status in snapshots:
        last = input_sample(status)
        if last == "busy":
            return last
        if isinstance(last, int):
            if first is None:
                first = last
            elif last > first:
                return "audio"
    if first == last == 0 and locked:
        return "locked"
    return last if isinstance(last, str) else "no_audio"
