"""CoreAudio device ownership check. Tests supply synthetic process and device tables."""
from __future__ import annotations

import ctypes
import re
import struct
from typing import List

_ca = _sys = None


class _Addr(ctypes.Structure):
    _fields_ = [("sel", ctypes.c_uint32), ("scope", ctypes.c_uint32), ("element", ctypes.c_uint32)]


def _code(s: str) -> int:
    return struct.unpack(">I", s.encode())[0]


def _get(obj: int, sel: str) -> bytes:
    addr, size = _Addr(_code(sel), _code("glob"), 0), ctypes.c_uint32(0)
    if _ca.AudioObjectGetPropertyDataSize(ctypes.c_uint32(obj), ctypes.byref(addr), 0, None, ctypes.byref(size)):
        return b""
    buf = ctypes.create_string_buffer(size.value or 1)
    if _ca.AudioObjectGetPropertyData(ctypes.c_uint32(obj), ctypes.byref(addr), 0, None, ctypes.byref(size), buf):
        return b""
    return buf.raw[: size.value]


def _app_of(pid: int) -> str:
    """录音的常是 App 的子进程，要算到它的主 App 头上。返回主程序的路径。"""
    boss = _sys.responsibility_get_pid_responsible_for_pid(pid)
    return _pid_path(boss if boss > 0 else pid)


def _pid_path(pid: int) -> str:
    buf = ctypes.create_string_buffer(4096)
    _sys.proc_pidpath(pid, buf, 4096)
    return buf.value.decode("utf-8", "ignore")


def name_of(path: str) -> str:
    m = re.search(r"/([^/]+)\.app/", path)
    return m.group(1) if m else path.rsplit("/", 1)[-1]


# CoreAudio 在这台 Mac 仅有贾维斯收音时，也会列出下面的系统服务。
# 它们不证明用户在给另一个应用讲话。只排除完整的系统路径，不能按
# 进程简称过滤同名应用。唤醒、提交、插话和播放前后共用这一处判断。
_PASSIVE_SYSTEM_INPUTS = frozenset({
    "/System/Library/PrivateFrameworks/CoreSpeech.framework/corespeechd",
    "/usr/libexec/historicalaudiod",
})


_SYSTEM_CAPTURE = "/usr/libexec/replayd"


def _device_count(obj: int, scope: str) -> int | None:
    # 只问设备列表的字节长度。读不到和读到空列表必须分开。
    addr, size = _Addr(_code("pdv#"), _code(scope), 0), ctypes.c_uint32(0)
    status = _ca.AudioObjectGetPropertyDataSize(ctypes.c_uint32(obj), ctypes.byref(addr), 0, None, ctypes.byref(size))
    if status or size.value % 4:
        return None
    return size.value // 4


def _empty_system_capture(obj: int, pid: int, inputs) -> bool:
    # 此机的系统服务有时标记输入活跃，实际没有列出任何设备。
    # 必须能用本机窗口的输入作对照。查询失败、进程归属不一致、
    # 另有设备或正在使用输出流时，保留原来的静默保护。
    try:
        return (_pid_path(pid) == _SYSTEM_CAPTURE
                and _get(obj, "piro") == bytes(4)
                and all(_device_count(obj, scope) == 0 for scope in ("inpt", "outp", "glob"))
                and any(name.lower() in ("贾维斯", "jarvis") and (_device_count(other, "inpt") or 0) > 0
                        for other, _, _, name in inputs))
    except (OSError, AttributeError, ValueError, TypeError, ctypes.ArgumentError):
        return False


def recording_apps() -> List[str]:
    """除常驻系统监听服务以外，正在录音的 App 名，去重，按系统给的顺序。包括贾维斯自己，由调用的人去掉。"""
    global _ca, _sys
    try:
        if _ca is None:
            _ca = ctypes.CDLL("/System/Library/Frameworks/CoreAudio.framework/CoreAudio")
            _sys = ctypes.CDLL("/usr/lib/libSystem.dylib")
        raw = _get(1, "prs#")  # 所有连着声音系统的进程
        inputs = []
        for obj in struct.unpack(f"<{len(raw) // 4}I", raw):
            if _get(obj, "piri")[:1] not in (b"", b"\0"):  # 正在收音
                # 枚举过程中系统服务可能刚好退出，不能连带清空已经看到的通话。
                raw_pid = _get(obj, "ppid")
                if len(raw_pid) != 4:
                    continue
                pid = struct.unpack("<i", raw_pid)[0]
                path = _app_of(pid)
                if path in _PASSIVE_SYSTEM_INPUTS:
                    continue
                inputs.append((obj, pid, path, name_of(path)))
        found: List[str] = []
        for obj, pid, path, name in inputs:
            if path == _SYSTEM_CAPTURE and _empty_system_capture(obj, pid, inputs):
                continue
            if name and name not in found:
                found.append(name)
        return found
    except Exception:
        return []
