"""Use only CoreAudio's existing input-activity signal while preparing and playing local speech.
No new recording, no app names sent to the UI and no timers outside an active playback.
"""
import asyncio
import re

_BROWSER=re.compile(r'^(Safari|Google Chrome|Chrome|Arc|Firefox|Microsoft Edge|Brave Browser|Chromium|Opera|Vivaldi|Zen)( |$)',re.I)
_SELF=re.compile(r'^(贾维斯|jarvis)$',re.I)

def occupied(scope,names):
    if scope not in ('native','browser'):return False
    # A browser normally owns the web session's microphone. It is impossible here
    # to distinguish two tabs in that browser. Native sessions need no exemption.
    return any(name and not _SELF.match(name) and (scope=='native' or not _BROWSER.match(name)) for name in names)

class OutputGuard:
    def __init__(self,probe,silence,period=.7,active=None):
        self.probe=probe
        self.silence=silence
        self.period=period
        self.active=active
        self.watcher=None
        self.turn=None
        self.generation=0
    def stop(self):
        self.turn=None
        self.generation+=1
        watch,self.watcher=self.watcher,None
        if watch and not watch.done() and watch is not asyncio.current_task():
            watch.cancel()
    async def _check(self,turn,scope,mark):
        try:
            apps=await asyncio.wait_for(asyncio.to_thread(self.probe),.25)
        except (OSError,RuntimeError,asyncio.TimeoutError):
            apps=[]
        if self.generation!=mark or self.turn!=turn:return False
        if occupied(scope,apps):
            self.stop()
            await self.silence(turn)
            return False
        return True
    async def recheck(self,turn,scope):
        if not scope:
            return True
        if turn != self.turn:
            return False
        return await self._check(turn,scope,self.generation)

    async def permit(self,turn,scope):
        if not scope:return True
        if self.turn==turn:return True
        self.stop()
        self.turn=turn;mark=self.generation
        if not await self._check(turn,scope,mark):return False
        async def watch():
            while self.turn==turn and self.generation==mark:
                await asyncio.sleep(self.period)
                if self.turn!=turn or self.generation!=mark:return
                if self.active is not None and not self.active(turn):
                    self.stop()
                    return
                if not await self._check(turn,scope,mark):return
        self.watcher=asyncio.create_task(watch())
        return True
