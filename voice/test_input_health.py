import unittest

from input_health import window_input


def frame(seconds, state="standby"):
    return {"linkReady": True, "clients": [
        {"id": "web-demo", "state": state, "heardSec": seconds},
        {"id": "remote", "state": "speaking", "heardSec": 999},
    ]}


class InputHealth(unittest.TestCase):
    health = {"wakeEnabled": True}

    def test_requires_growth(self):
        self.assertEqual(window_input(self.health, [frame(6), frame(6)]), "no_audio")
        self.assertEqual(window_input(self.health, [{}, frame(0), frame(1)]), "audio")
        self.assertEqual(window_input(self.health, [frame(0), frame(0)], locked=True), "locked")
        self.assertEqual(window_input(self.health, [frame(0), frame(2)], locked=True), "audio")

    def test_no_assumption_for_busy_disconnected_or_unavailable(self):
        self.assertEqual(window_input(self.health, [frame(7, "thinking")]), "busy")
        self.assertEqual(window_input(self.health, [{}]), "disconnected")
        self.assertEqual(window_input(self.health, [frame(None)]), "unknown")
        self.assertEqual(window_input({}, []), "unknown")
        self.assertEqual(window_input({"wakeEnabled": False}, []), "off")
        self.assertEqual(window_input({"hostMicEnabled": True}, []), "host")
