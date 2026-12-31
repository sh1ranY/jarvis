"""Local evidence for the start of a turn. A cue is never a command or a transcript."""
from __future__ import annotations
import asyncio
import re
import unicodedata
import numpy as np

# Only these values may leave a partial decode. Do not send names, snippets or file paths.
TOPICS = (
    ('wiki', r'知识库的?(?:维基|危机|微机|wiki)|维基|wiki'),
    ('board', r'数据[板版]|数据面板|仪表[盘板]|dashboard|星图'),
    ('study', r'学习(?:面)?[板版]|练习库|复习进度|错题|题库'),
    ('deadlines', r'截止|待办|倒计时|考试安排|日程|deadline'),
    ('today', r'今日面板|今天的?安排|今天的?面板|今日简报'),
    ('attention', r'注意力|时间都?花在'),
    ('messages', r'微信|消息|邮件|群聊|联系人|未读'),
    ('media', r'播放器|音乐|放首歌|放一首歌'),
    ('references', r'知识库|向量|课件|讲义|笔记|资料库|数据切分|新数据|数据库'),
    ('desktop', r'文件|文档|桌面|访达|计算器|浏览器|应用|屏幕|软件|备忘录|日历|预览|下载目录|safari|窗口|按钮|侧边栏|搜索栏|切换标签页'),
    ('task', r'派给|交给|工作进度|任务进度'),
)
_TOPICS = tuple((key, re.compile(pattern)) for key, pattern in TOPICS)
_NEVER = re.compile(
    r'别|不(?:想|愿|要|用|是|许|准|需要|该|对|可|必|让|再|能|打开|开|显示|调出|展示|播放|启动|点开|切换)|取消|等一等|算了|先等等|弄错|改成|撤回|没有?说|没让|'
    r'转述|这句话|那句话|的原话|帮[他她]|转告|假如|比如|比方|要是|据说|(?:他|她|老师|同学|视频|你刚才|我刚才|我刚|室友|有人|朋友|电影)(?:在|刚才|刚|里|又|上)?(?:问|讲|说|喊|让)|'
    r'你们|通话|开会|电话|跟别人|在聊天|给他|给她|给同学|给老|发(?:一?个)?(?:微信|邮件|消息)|发给|发送|删除|删掉|支付|付钱|转账|购买|登陆|登录|密码|验证码|权限|共享屏幕')
_LEAD = re.compile(r'^(?:你(?:能|帮|把|的|给|可|替|来|看|先|是|打|查|调|现在)|帮我|请|给我|替我|把|麻烦|调出|切到|打开|点开|启动|查看|显示|展示|拉出|查一下|搜一下|给我看|用播放器|在播放器|暂停播放器|放一?首歌|播放音乐|暂停音乐|我(?:今天|最近|的|有哪些|有什么|这周|上次)|今天我|这周我)')
_ACTION = re.compile(r'(?:打开|调出|切到|展示|拉出来|显示|点开|查一下|帮我|把我|给我|找一下|用播放器|启动|请你|帮忙|放一?首歌|播放音乐|暂停(?:播放器)?音乐|怎么|如何|有哪些|几条|多少)')
_APP = re.compile(r'^(?:请你?|麻烦你?|你|帮我|给我|替我|先){0,4}(?:打开|启动|点开|切到|切换到|调出)(?:一下)?[a-z\u3400-\u9fff][a-z0-9\u3400-\u9fff]{1,22}$')
_NAME = re.compile(r'^(?:喂|嗨|嘿|hey|你好)?(?:贾维斯|jarvis)')
_SHOW = re.compile(r'打开|调出(?:来)?|展示|拉出来|显示|切到')
_TERM = re.compile(r'(?<=[你我]的)知识[苦故](?=是?怎么|如何|里|中|的数据|的更新|有没有)')

def framed(samples, quiet_frames, after_name):
    """Keep the 160 ms decoder margin, without waiting for or discarding speech.
    Only exact digital zeros from a short separate wake are expendable. Never
    trim background audio or mic input below an arbitrary noise threshold.
    """
    if not 2<=quiet_frames<5:return samples
    if after_name and len(samples)>=2560:
        # Keep a frame before the very first nonzero sample.
        head=np.flatnonzero(samples[:1536])
        start=min(2,max(0,(int(head[0]) if head.size else 1536)//512-1))*512
        samples=samples[start:]
    return np.pad(samples,(0,(5-quiet_frames)*512))

def compact(text):
    return re.sub(r'[\s.,，。!！?？、~…]+', '', unicodedata.normalize('NFKC', text or '').casefold())

# Homophones alone never identify a person, authorize a turn, or change a verb.
# Only an explicit, complete board request can receive a technical label correction.
_FILL = re.compile(r'^(?:嗯|哦|呃|那个|然后|就是){1,3}')
_TASK_LABEL = re.compile(r'[代待带袋][办半拌]面板')
_TASK_COMMAND = re.compile(
    r'(?:(?:你好|嘿)?贾维斯)?(?:请你?|麻烦你?|你|可以|帮我|替我|给我|能不能|可不可以){0,5}'
    r'(?:(?:打开|调出|展示|显示)(?:一下)?(?:我的)?待办面板|'
    r'把(?:我的)?(?:那个|这个)?待办面板(?:给我|帮我)?(?:打开|调出来?|展示|显示))(?:一下)?(?:吧|啊|好吗|吗)?')


def task_label(text):
    if text and '面板' in text:
        fixed=_TASK_LABEL.sub('待办面板',text)
        if fixed!=text and _TASK_COMMAND.fullmatch(_FILL.sub('',compact(fixed))):
            return fixed
    return text


def terms(text):
    '''Bounded technical spellings. Never introduce an action, destroy a negation or change a number.'''
    text = task_label(text)
    if not text or _NEVER.search(text) or not re.search(r'谁|怎么|如何|什么|哪些|多少|更新|判断|检索|加入|为什么',text):
        return text
    if re.search(r'打开|执行|点开|调出|显示|导出|文件名|原话|录音|听写|这句话',text):
        return text
    return _TERM.sub('知识库', re.sub(r'[像象相项]量(?=切分|分块|检索|索引|数据库|嵌入)', '向量', text))

_DISPLAY = re.compile(r'数据[板版]|学习[板版]|(?:学习|数据|待办|注意力|今日)面板|仪表盘')
# A clipped final consonant in a short, otherwise complete display question
# can justify a second listen. Only the other two decoders can supply a command.
_CHECK_PANEL = re.compile(r'^(?:你)?(?:能不能|可不可以)?(?:帮我|给我)?把(?:我的?)?(?:这个|那个)?(?:数据|学习)([一-龥])([调掉])出来(?:一下|吗|吧|啊)?$')
def _check_panel(s):
    # Ring-buffer boundaries can cut the first syllable of a filler. A
    # fragment schedules local verification but is never counted as a vote.
    if s.startswith(('后','个')) and _DISPLAY.search(s):
        return bool(_PANEL.fullmatch(s[1:]) and _SHOW.search(s))
    if '出来' not in s or not (m:=_CHECK_PANEL.fullmatch(_FILL.sub('',s))):
        return False
    # 调出 can refer to the digital board. 打开学习本 can be literal.
    if m[1]=='本' and '学习本调出来' in s:
        return True
    if m[1] in '班办' or (m[1] in '版板' and m[2]=='调'):
        return False
    from words import syllable
    return syllable(m[1]) in ('ban','wan')

def request_form(text):
    # Compare whole requests. Drop filler only before a panel request, never before
    # a file name, contact, ordinary sentence or a competing device's wake word.
    if _check_panel(text) or (_DISPLAY.search(text) and re.search(r'打开|调出|掉出来|展示|显示|切到|看一下',text)):
        text=_FILL.sub('',text)
        text=re.sub(r'^(?:你)?(?:能不能|可不可以)(?=(?:帮我|给我)?(?:把|将))','',text)
    return re.sub(r'^(?:你)?(?:能不能|可不可以)(?=(?:帮我|给我)?(?:打开|调出|展示|显示))','',text)

_NEAR=re.compile(r'^(?:你好|嘿|嗨)?(?:[蒋佳家假乔]维斯|贾[威唯]斯)')
_PANEL=re.compile(r'(?:你|帮我|请|给我|把|将|我的?|那个|一下|打开|调出|展示|显示|拉出来|切到|麻烦){0,9}(?:数据[版板本]|学习[版板]|(?:数据|学习|注意力|待办|今日)面板|仪表盘)(?:给我|替我|帮我)?(?:打开|调出来?|显示|拉出来)?(?:一下|吧|好吗|谢谢)?')
def _topic_request(q):
    return (_PANEL.fullmatch(q) and _SHOW.search(q)) or re.fullmatch(
        r'你(?:知道|能告诉我|能说说|的|是)?(?:是?谁给你做的|谁负责的|怎么做的|如何做的|怎么做|如何做)?(?:向量切分|知识库)(?:是谁做的|怎么更新|怎么切分|如何更新)?(?:吗|呢)?',q)

_PANEL_REVIEW=re.compile(r'^(?!戴|小|老|贾|他|她|你|我)[\u4e00-\u9fff]维斯((?:你|请|帮我|请你)?把(?:我的?)?(?:数据|学习)[板版本班]打开(?:一下|吧)?)$')
_OWNER_QUERY=re.compile(r'^你(?:知道|能告诉我)?是?谁给你做的?[\u4e00-\u9fff]{2,7}(?:吗|呢)?$')

def reviewable(text):
    """A near name can only schedule a local review. It never matches a wake pattern."""
    t=compact(terms(text))
    if _check_panel(t):return True
    body=_NEAR.sub('',t)
    return bool(not _NEVER.search(t) and (_NEAR.match(t) and (_topic_request(body) or _OWNER_QUERY.fullmatch(body)) or
                _PANEL_REVIEW.fullmatch(t) or
                '数据本' in t and _PANEL.fullmatch(t) and _SHOW.search(t)))

def reviewed_body(votes):
    # Require a literal configured name in a separate decoder and a complete
    # matching clause in another. Route as unnamed, never as an explicit wake.
    if _check_panel(compact(votes[0])) or not reviewable(votes[0]):return ''
    heard=[compact(terms(v)) for v in votes if v]
    if any(_NEVER.search(v) or re.search('戴维斯|小爱同学|小度|小李|小王|siri|alexa|google|小维斯',v) for v in heard):return ''
    panel=_PANEL_REVIEW.fullmatch(heard[0])
    if panel and (not _NEAR.match(heard[0]) or '班' in heard[0]):
        if len(heard)!=3 or not all(_NAME.match(v) for v in heard[1:]):return ''
        first=re.sub('([据习])[版本班]打开',r'\1板打开',panel[1])
        return first if _PANEL.fullmatch(first) and all(
            _NAME.sub('',v).replace('版','板')==first for v in heard[1:]) else ''
    named=bool(_NEAR.match(heard[0]))
    if named and not any(_NAME.match(v) for v in heard[1:]):return ''
    bodies=[_NAME.sub('',_NEAR.sub('',v)).replace('数据版','数据板') for v in heard]
    for v,q in zip(heard,bodies):
        if named and not _NAME.match(v):continue
        if not named and (q!=v.replace('数据版','数据板') or '数据板' not in q):continue
        # A third decoder can be incomplete. It cannot contradict a target,
        # switch to a different action or address a different person.
        if any(other!=q and (
                (_topic_request(other) and other.replace('数据本','数据板')!=q)
                or re.search(r'请问|同事|同学|老师|朋友|室友|电话|提到|听说|说过|说的是|我说|他说|她说|这句话|换成|关闭|关掉|取消|播放|暂停|计算器|备忘录|音乐|邮件|日历|文件|app|浏览器|网站|网址|打开网页',other)
                or _SHOW.search(other) and not _PANEL.fullmatch(other))
               for other in bodies):
            continue
        if '数据本' not in q and bodies.count(q)>=2 and _topic_request(q):
            return q
    return ''

# The name can end in its own VAD window. Only previsualize the very next
# question. These rules do not participate in standby admission or execution.
_ASKED = tuple((key,re.compile(r"^(?:我|我的|你看|查一下|帮我看看)?(?:今天|昨天|这周|刚才|最近|现在|接下来|这几天)?(?:我|我的|的)?"+part)) for key,part in (
    ("messages",r"(?:微信|邮件|未读|消息|收件箱)"),
    ("study",r"(?:学习|复习|做题|错题|刷题)"),
    ("deadlines",r"(?:离|距离|还有多久|还有几天|下一门|下次)?(?:期末|考试|截止)"),
    ("today",r"(?:是几月|是星期|几月几号|星期几|几点|伦敦几点)")
))
# These four icons exist only while a partial is being heard. They deliberately
# have no representation in topic(...,final=True), which can admit a request.
_STUDIO_CUES=tuple((k,re.compile(p)) for k,p in (
    ('route',r'(?:演示|打开|规划|显示|展示|看看|看一下|查看|查一下|预览|预演|试试|来个)(?:一下|一个)?(?:这条|我的)?(?:地图|路线|导航|步行路线|驾车路线)|从.{1,18}到.{1,18}(?:怎么走|的?路线|的?导航)'),
    ('sketch',r'(?:用|根据|照着|按)(?:这|本|当前)?(?:道|个)?题(?:干|目)?(?:里|中)?(?:的)?(?:条件|数据|参数|数值)?(?:给我)?画|画(?:一下|一张|一个|出|个|张)?(?:采样|波形|正弦|信号|充电曲线|电容)'),
    ('mark',r'(?:圈出|圈一下|框出|框一下|标出|高亮|用(?:箭头|光点)(?:指一下|指向|指出|标出|标记)?|标一下|指出)(?:来|一下|题中|题目里|这个|题干里|题里的)?(?:选项|答案|第|学号|主键|外键|频率|波形|图中|题干|电阻|电容|按钮|放大|缩小|[一二三四五六七八九十0-9]+(?:赫兹|微法|千欧))'),
    ('lesson',r'(?:演示|讲解|讲讲|解释|教我|展示|试做|打开|看看)(?:一下|一遍|一道|这道|当前)?(?:数据库|主键|外键|内连接|左连接|时序图|实序图|采样|信号|充电|电容|标注示例|讲题|题目|题|例题)|(?:这|当前)道题(?:我|该|要|怎么|为啥|为什么|能不)')
))
_CUE_LEAD=re.compile(r'^(?:请你?|麻烦你?|帮我|给我|你能不能|能不能|你可以|可以){0,3}')
def studio_cue(text, *, standby=False,named=False):
    if not text or len(text)>100 or standby and not named or re.search('[“”「」:：]',text):return ''
    s=compact(text)
    if _NEVER.search(s) or re.search(r'他说|她说|人家|老师|同学|朋友|以前|昨天|刚才|你们|别的|看见|提到|你说|听说|如果|以为|不对|先停|改口|重来|还是算|帮忙跟|提醒|发个|然后发|不要|不要了',s):return ''
    if named:s=_NAME.sub('',s)
    s=_CUE_LEAD.sub('',s)
    return next((k for k,p in _STUDIO_CUES if p.match(s)),'')

def topic(text, *, standby=False, named=False, final=False, invited=False):
    """An inexpensive privacy filter. Final permission lives at the Mac gateway."""
    s = request_form(compact(terms(text)))
    if not s or len(s)>128 or _NEVER.search(s):
        return ''
    s = _NAME.sub('', s) if named else s
    if not final and not standby and (invited or named):
        for key,pattern in _ASKED:
            if pattern.search(s):return key
    if not named and _topic_request(s) and re.search('向量切分|知识库',s):
        return 'references'
    if not named and (not _LEAD.search(s) or (standby and final and not _ACTION.search(s))):
        if not (_DISPLAY.search(s) and re.match(r'^(?:我想要?看一下|(?:你)?可以帮我(?:把|打开|调出)|你?看一下)',s)):
            return ''
    for kind, regex in _TOPICS:
        if regex.search(s):
            return kind
    if final and _APP.fullmatch(s):
        return 'desktop'
    return ''

def corroborated(chosen, candidates):
    """Two different on-device decoders must hear the same request, including the target."""
    def key(s):
        s = request_form(_NAME.sub('', compact(terms(s))))
        return re.sub(r'(学习|数据)版(?=打开|调出|给我|展示|一下|吧|啊|$)',r'\1板',s)
    target = key(chosen)
    if len(target)<3 or _NEVER.search(target) or _check_panel(target):
        return False
    votes = [key(s) for s in candidates if s]
    return (votes.count(target)>=2 and
            not any(_NEVER.search(s) or re.search(r'^(?:小爱同学|siri|小度小度|嘿siri|heygoogle|alexa)',s) for s in votes))

def same_display(left,right):
    """Do not invoke a third model solely to decide a panel's spelling."""
    a,b = compact(left),compact(right)
    if not a or not b or _NEVER.search(a+b):
        return False
    exact = r'(?:(?:你好|嘿)?贾维斯)?(?:你|帮我|请|给我|把|将|我的?|那个|一下|打开|调出|展示|显示|拉出来|切到){1,8}(?:数据|学习)[版板](?:给我)?(?:打开|调出来|拉出来)?(?:吧|啊|一下|好吗)?'
    return (bool(_SHOW.search(a) and re.fullmatch(exact,a) and re.fullmatch(exact,b))
            and a.replace('版','板') == b.replace('版','板'))

_SURFACE_VERB=re.compile(r'打开|开启|调出|切(?:换)?[到出]|转到|唤出|叫出|点开|给我看|帮我看|拉出|显示|展示|演示|进入|切进|展开|导航到|规划|怎么走|怎么去|带我去')
_SURFACE_NOUN=re.compile(r'数据[版板]|学习[版板台]|练习库|面板|仪表盘|导航|地图|路线|题库|试卷|模考|教具|教学|白板|画板|课堂|充电|时序图|主键|外键|示例|曲线|课件|图解|动[效画]|采样|波形|事务隔离')
def after_correction(text: str, wait: int) -> int:
    """Keep an early cue, then hear another clause before changing a surface.

    Twenty 32 ms silent frames leave space for a breath and a VAD onset.
    This is only a lower bound. Never reduce the action or uncertainty wait.
    """
    s=compact(text)
    if (_SURFACE_VERB.search(s) and _SURFACE_NOUN.search(s)
            or re.match(r'^(?:(?:你好|嘿)?贾维斯)?(?:你|请|先|帮我|给我|麻烦你?){0,4}从.{2,48}(?:到|去|前往).{2,48}(?:怎么走|怎么去|如何走|有多远|路线|导航)$',s)):
        return max(wait,640)
    return wait

def settle(text, wait, *, safe, automatic, interrupted, addressed=False):
    """Shorten a complete, reversible display command only. Keep time for a change of mind."""
    if not safe or interrupted:return wait
    s = compact(text)
    if len(s)>32 or _NEVER.search(s) or not _SHOW.search(s):return wait
    if not re.search(r'(?:数据[板版]|学习[板版]|(?:数据|学习|注意力|待办|今日)面板|仪表盘|打开|调出来?|显示|拉出来)(?:一下|吧|好吗|谢谢)?$',s):
        return wait
    if not re.search(r'数据[板版]|学习[板版]|(?:数据|学习|注意力|待办|今日)面板|仪表盘',s):return wait
    # Only a literal, fully formed request for a reversible panel after a
    # fresh wake is eligible. An app, file, music or implied request is not.
    if addressed and not automatic:
        request=_NAME.sub('',s)
        if re.fullmatch(r'(?:我|请你?|你|替我|帮我|给我|把|那个|我的|一下|调出|展示|打开|显示|先){0,9}(?:数据[板版]|学习[板版]|(?:数据|学习|注意力|待办|今日)面板|仪表盘)(?:给我|替我|帮我)?(?:打开|调出来?|显示|拉出来)?(?:一下|吧|好吗|谢谢)?',request):
            return min(wait,160)
    # Bare requests from standby can be a quoted command or the beginning
    # of a correction. Keep the topic visible but delay even reversible actions.
    if automatic and not re.search(r'你|帮我|我的|给我|替我|请',s):
        return max(wait,864)
    return min(wait,384 if automatic else 320)

# Keep only the lifetime of an accepted technical topic in the same session.
# A third decoder may decide a disputed noun in a follow-up, never an action.
LIBRARY_PROMPT='知识库、课件、索引、向量检索、向量切分、资料。'
_FOLLOW=re.compile(r'(?P<start>(?:那|我|想|就|问|一下|知道|是|说|你|请|告诉我|之前|上次|刚才|刚刚|这些|那些|那个|这个|原来|的){0,14})(?P<noun>向量|[相项像香象响][量亮料梁链])(?P<end>(?:是|到底是)?(?:谁|怎么|如何)(?:给你|帮你|负责|来|去)?(?:切分|切|分块|分段|做|建索引|检索|更新)(?:出来|起来)?(?:的|呢|啊|吗){0,2})')
def library_dispute(a,b):
    first,second=(_FOLLOW.fullmatch(compact(t)) for t in (a,b))
    if (first and second and first['noun']!=second['noun'] and
        first['start']==second['start'] and first['end']==second['end']):
        return first['start']+'向量'+first['end']
    return ''

def confirmed_call(votes):
    """After a side conversation require two full literal calls for the same reversible panel.
    A topic, a fragment, a wake-like name or a prompt match on its own grants no permission.
    """
    fast, apple, third = votes
    if not _PANEL_REVIEW.fullmatch(compact(fast)) or not apple or not third:
        return False
    body = reviewed_body(votes)
    if not body or not _PANEL.fullmatch(body) or not _SHOW.search(body):
        return False
    return all(compact(v).replace('数据版','数据板').replace('学习版','学习板')
               == '贾维斯'+body for v in (apple,third))


class Preview:
    """One bounded best-effort worker per microphone. Never queue behind a final ASR job."""
    def __init__(self):
        self.library_until=0.
        self.enabled=False
        self.direct=False
        self.returning=False
        self.job=None
        self.bystander_until=0.
        self.reset_address()
        self.is_tail=False
        self.invited_until=0.
        self.invited=False
        self.clear()

    def reset_address(self):
        self.clause_until=0.
        self.follows_other=False

    def side_clause(self,end):
        # An ASR veto can land at the first comma. Keep no words or audio.
        # Measure from the last voiced frame, never from decoder completion.
        self.clause_until=end+1.28

    def hold(self, end):
        # Retain only a deadline. The next clause of a quoted instruction may begin
        # several seconds later. Explicit addressing remains available.
        self.bystander_until=max(self.bystander_until, end+5.)

    def accepted(self,text,now):
        self.library_until=now+30. if self.enabled and re.search(r'向量(?:切分|分块|检索|索引|库)|资料库|知识库',compact(terms(text))) else 0.

    def start(self, now):
        self.is_tail=now<self.bystander_until
        self.follows_other=now<self.clause_until
        self.invited=now<self.invited_until
        self.invited_until=0.

    def clear(self):
        self.literal_lead=False
        self.next_frame=24
        self.current=''
        self.epoch=object()
        if self.job and not self.job.done():self.job.cancel()
        self.job=None

    def consider(self, session, mic_probe):
        if not self.enabled or session._unsure or session._soft_started or session._silence:
            return
        n=len(session._chunks)
        if n<self.next_frame or n>245 or (self.job and not self.job.done()):return
        self.next_frame=n+(10 if n<110 else 23)
        hub=session.hub
        if hub.quick_asr.locked() or hub._asr_slots.locked():return
        self.job=asyncio.create_task(self._peek(session,session._utt,self.epoch,mic_probe))

    async def _peek(self,s,utt,epoch,probe):
        def valid():
            return (epoch is self.epoch and self.enabled and not s._closed and s._utt==utt and
                    s._in_speech and not s._soft_started and not s._sealed and s._silence<=3)
        if not valid():return
        try:
            async with asyncio.timeout(.24):
                cfg=s.hub.get_config()
                async with s.hub.quick_asr:
                    if not valid():return
                    samples=np.concatenate(s._chunks)
                    res=await s.hub.recognize_once(samples,cfg.get('assistantName','贾维斯'),
                        cfg.get('wakePhrase','hey jarvis'),'sensevoice',None,True)
                if not valid():return
                named=s._match(res.text)[1]
                if named and len(samples)<33500 and compact(res.text).startswith('贾维斯'):
                    self.literal_lead=True
                if self.follows_other and not named:return
                standby=s.state=='standby'
                if standby and not (named or self.direct and not self.is_tail):return
                kind=studio_cue(res.text,standby=standby,named=named) if not self.is_tail else ''
                if not kind:kind=topic(res.text,standby=standby,named=named,invited=self.invited and not self.is_tail)
                if kind==self.current:return
                apps=await asyncio.to_thread(probe)
                if valid():
                    self.current=kind
                    await s.hub.to_brain(dict(t='cue',session=s.sid,utt=utt,kind=kind,apps=apps,named=named))
        except (OSError,RuntimeError,ValueError,asyncio.TimeoutError,AttributeError,TypeError):
            return  # Preview is optional. A miss never disables final recognition.
