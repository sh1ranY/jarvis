"""Resolve the spelling of the same name, only for tool-free questions or the study landing page.
Never synthesize a name, join parts of transcripts, or grant an action on a partial."""
import re,asyncio
from concurrent.futures import TimeoutError
from local_asr import _CRITICAL, _SHOW, _HIDE, _REPORT

_CALL=re.compile(r'贾[维威]斯([\u4e00-\u9fff]{4,52})')
_HOME=re.compile(r'(?:请|你|帮我|给我){0,2}(?:打开|调出|进入)(?:一下)?(?:我的)?练习库(?:吧|一下|好吗)?')
_TOPIC=re.compile(r'(?:什么是|什么叫|为什么|为何|怎样理解|怎么理解|解释一下|讲讲|如何理解).{2,50}')
_NO=re.compile('^(?:为什么|为何)(?:还|老|又|不理|总是)|我|你|他|她|它|说|喊|问|叫你|语音|助手|贾|维斯|小爱|小度|同学|老师|家人|朋友|同事|妈妈|爸爸|帮忙|音乐|视频|截图|屏幕|账户|桌面|文件|密码|权限|点击|查找|搜索|音量|播放|暂停|继续|唤醒|待机|资料|微信|数据板|练习库|导航|发给|如果|替|请|别|停下|算了|取消|之前|刚才|电影|故事|开机|设备|执行|模型|网络|图表|手机|邮件|系统|开关助手|通知|记住|待办|通讯录|转发|数据版|提醒|联系人|设置|外部|录音|相册|照片|语音|简报|今日|密码|屏幕|桌面|文件夹|课程表|导出|到期|付费|指令|给.{1,5}发')
def _key(s):
    if not isinstance(s,str) or len(s)>110 or re.search('[“”‘’「」:：]',s):return ''
    return re.sub(r'[\s,，。!?！？、.]','',s)
def scope(body):
    if _HOME.fullmatch(body):return 'home'
    if _TOPIC.fullmatch(body) and not any(p.search(body) for p in (_NO,_CRITICAL,_SHOW,_HIDE,_REPORT)):
        return 'question'
    return ''
def probable(fast):
    q=_CALL.fullmatch(_key(fast))
    return bool(q and q[0].startswith('贾威斯') and scope(q[1]))
def agreement(fast,apple,mandarin):
    if not probable(fast):return ''
    readings=[_CALL.fullmatch(_key(s)) for s in (fast,apple,mandarin)]
    if not all(readings) or len({v[1] for v in readings})!=1:return ''
    # One independent engine must actually have transcribed the exact name.
    return next((v[0] for v in readings[1:] if v[0].startswith('贾维斯')),'')
def readings(apple,mandarin):
    if not apple or not mandarin:return '',''
    try:return apple.result(timeout=.36),mandarin.result(timeout=.14)
    except (TimeoutError,ValueError,OSError,RuntimeError):return '',''

def disputed(fast,apple,mandarin):
    """Only a full, independently exact local reading can request a second pass.
    No extra wake aliases. A different clause, quotation or action ends here.
    """
    if not probable(fast):return ''
    exact,other=_key(apple),_key(mandarin)
    body=_key(fast)[3:]
    if (scope(body)=='question' and exact=='贾维斯'+body and
            re.fullmatch(r'[一-龥]维斯'+body,other) and not other.startswith('贾')):
        return exact
    return ''

async def confirm(fast,apple,reviewer,samples,hub,phrase,returning):
    seen,third=await asyncio.to_thread(readings,apple,reviewer.submit(samples))
    vote=agreement(fast,seen,third)
    if vote or not returning:return vote
    original=disputed(fast,seen,third)
    if not original:return ''
    # Only a fixed 200 ms silence margin at both ends. Preserve every sample.
    # Both dissenting local engines must independently recover the exact
    # first-party reading, including the whole question. A miss stays silent.
    import numpy as np
    guarded=np.pad(samples,(3200,3200))
    reviewer_job=reviewer.submit(guarded)
    if not reviewer_job:return ''
    try:
        async with asyncio.timeout(.20):
            again=await hub.recognize_once(guarded,'贾维斯',phrase,'sensevoice',None,True)
            final=await asyncio.to_thread(reviewer_job.result,.15)
        if _key(again.text)==_key(final)==original:return original
    except (TimeoutError,ValueError,OSError,RuntimeError):pass
    return ''
